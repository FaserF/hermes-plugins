//! Dedicated 60 Hz USB HID hardware worker thread.

use super::*;
use super::usb_commands::handle_hardware_command;

pub fn spawn_usb_hardware_worker(
    cfg: DaemonConfig,
    state: Arc<RwLock<SharedLightingState>>,
    ambilight_state: Arc<RwLock<crate::ambilight::AmbilightRuntimeState>>,
    mut cmd_rx: mpsc::UnboundedReceiver<HardwareCommand>,
    event_tx: broadcast::Sender<DaemonEvent>,
) {
    thread::Builder::new()
        .name("gamakay-usb-worker".into())
        .spawn(move || {
            let frame_interval =
                Duration::from_secs_f64(1.0 / f64::from(cfg.target_fps.clamp(15, 120)));
            let start_instant = Instant::now();
            let mut audio_vis: Option<WasapiAudioVisualizer> = None;
            let mut last_clock_sync = Instant::now() - Duration::from_secs(3600);
            let mut last_screen_sysinfo = Instant::now() - Duration::from_secs(3600);
            let mut last_telemetry = Instant::now() - Duration::from_secs(3600);
            let mut last_side_color: Option<Rgb> = None;
            let mut last_side_sync_at = Instant::now() - Duration::from_secs(10);
            let mut last_ram_sync_active = false;
            let mut accent_cache = read_windows_accent_color();
            let mut last_accent_poll = Instant::now();
            let mut was_idle = false;
            let mut last_idle_blank = Instant::now() - Duration::from_secs(10);

            // Background non-blocking host metrics sampler so 60 Hz USB RGB streaming never stalls on nvidia-smi/WMI
            let cached_metrics = Arc::new(RwLock::new(crate::windows_pc::gather_host_metrics()));
            {
                let metrics_ref = Arc::clone(&cached_metrics);
                let _ = thread::Builder::new()
                    .name("omnidesk-metrics-sampler".into())
                    .spawn(move || {
                        loop {
                            thread::sleep(Duration::from_secs(5));
                            let m = crate::windows_pc::gather_host_metrics();
                            if let Ok(mut w) = metrics_ref.write() {
                                *w = m;
                            }
                        }
                    });
            }

            loop {
                let mut devs = match GamakayDevice::open_all() {
                    Ok(list) if !list.is_empty() => list,
                    Ok(_) => {
                        debug!("No RY5088/Akko keyboard connected; retrying in 2s");
                        thread::sleep(Duration::from_secs(2));
                        continue;
                    }
                    Err(e) => {
                        debug!(error = %e, "Keyboard not connected; retrying in 2s");
                        thread::sleep(Duration::from_secs(2));
                        continue;
                    }
                };
                let mut dev = devs.remove(0);
                let mut secondary_devs = devs;

                if let Ok(id) = dev.read_identity() {
                    info!(
                        model = %id.model_name,
                        dev_id = id.dev_id,
                        usb_ver = format!("0x{:04X}", id.usb_version),
                        battery = id.battery_pct,
                        "Connected to GamaKay keyboard"
                    );
                    let prof = dev.get_profile().unwrap_or(0);
                    let poll = dev
                        .get_polling_rate()
                        .map(PollingRate::as_hz)
                        .unwrap_or(8000);
                    let mled = dev.get_light_setting().unwrap_or_default();
                    let sled = dev.get_side_light_setting().unwrap_or_default();
                    let mcfgs = dev.get_all_magnetism_configs().unwrap_or_default();
                    if let Ok(mut guard) = state.write() {
                        guard.last_identity = Some(id);
                        guard.active_profile = prof;
                        guard.polling_hz = poll;
                        guard.main_light = mled;
                        guard.side_light = sled;
                        guard.magnetism_configs = mcfgs;
                    }
                    let _ = dev.sync_screen_clock(now_rtc_timestamp());
                }

                // Main 60 Hz event & streaming loop while device stays connected
                loop {
                    let tick_start = Instant::now();

                    // 1. Drain pending control commands from MQTT / REST / WS
                    while let Ok(cmd) = cmd_rx.try_recv() {
                        handle_hardware_command(&mut dev, &state, cmd);
                    }

                    // 2. Poll MI_01 for Smart-Home KC_HA_* key events (0xB3)
                    if let Ok(Some(ev)) = dev.poll_ha_key_event() {
                        let _ = event_tx.send(DaemonEvent::SmartHomeKey(ev));
                    }

                    // 3. Periodic RAM RTC clock sync (0x28) and live hardware telemetry (0x22)
                    // Staggered so 0x28 and 0x22 never collide on the same USB HID tick.
                    let clock_interval = if cfg.clock_sync_interval_sec == 0 {
                        0
                    } else {
                        cfg.clock_sync_interval_sec.clamp(10, 30)
                    };
                    let mut synced_clock_this_tick = false;
                    if clock_interval > 0
                        && last_clock_sync.elapsed() >= Duration::from_secs(clock_interval)
                    {
                        let mut ts = now_rtc_timestamp();
                        if let Ok(g) = state.read() {
                            ts.date_format = match g.tft_date_format.as_str() {
                                "DD.MM.YYYY" => 1,
                                "YYYY-MM-DD" => 2,
                                "MM/DD/YYYY" => 3,
                                _ => 0,
                            };
                        }
                        if let Err(e) = dev.sync_screen_clock(ts) {
                            warn!(error = %e, "Failed to sync TFT RTC clock (0x28)");
                        }
                        last_clock_sync = Instant::now();
                        synced_clock_this_tick = true;
                    }

                    // Periodic Hardware Monitor Screen Update (Opcode 0x22, RAM-only, every 5s — non-blocking)
                    if !synced_clock_this_tick
                        && last_screen_sysinfo.elapsed() >= Duration::from_secs(5)
                    {
                        last_screen_sysinfo = Instant::now();
                        if let Ok(m) = cached_metrics.read() {
                            let mem_used = (m.ram_total_gb - m.ram_free_gb).max(0.0).round() as u16;
                            let mem_tot = m.ram_total_gb.round() as u16;
                            let disk_avail = m.disk_free_gb.round() as u16;
                            let disk_tot = m.disk_total_gb.round() as u16;
                            let cpu_pct = m.cpu_usage_pct.clamp(0.0, 100.0).round() as u8;
                            let temp_c =
                                m.gpu_temp_c.unwrap_or(45.0).clamp(0.0, 120.0).round() as u8;

                            let info = ScreenSystemInfo {
                                disk_available_gb: disk_avail,
                                disk_total_gb: disk_tot,
                                mem_used_gb: mem_used,
                                mem_total_gb: mem_tot,
                                cpu_usage_pct: cpu_pct,
                                cpu_temp_c: temp_c,
                                net_up_gb: 0,
                                net_down_gb: 0,
                            };
                            if let Err(e) = dev.push_screen_system_info(info) {
                                warn!(error = %e, "Failed to push TFT system info (0x22)");
                            }
                        }
                    }

                    // 4. Periodic battery/telemetry broadcast every 15s
                    if last_telemetry.elapsed() >= Duration::from_secs(15) {
                        if let Ok((bat, online)) = dev.channel_mut().read_battery_status()
                            && let Ok(mut g) = state.write()
                        {
                            if let Some(ref mut id) = g.last_identity {
                                id.battery_pct = bat;
                                id.is_online = online;
                            }
                            let _ = event_tx.send(DaemonEvent::Telemetry {
                                battery_pct: bat,
                                online,
                                profile: g.active_profile + 1,
                                polling_hz: g.polling_hz,
                                lighting_owner: g.effective_owner().as_str().to_owned(),
                            });
                        }
                        last_telemetry = Instant::now();
                    }

                    // 5. Auto-off Keyboard LEDs on user idle (15+ min), wake immediately on input
                    let idle_active = crate::windows_pc::is_user_idle(cfg.idle_off_minutes);
                    let (owner, has_overlays) = if let Ok(mut g) = state.write() {
                        (g.effective_owner(), g.has_active_overlays())
                    } else {
                        (LightingOwnerMode::Hardware, false)
                    };

                    if idle_active {
                        if !was_idle {
                            info!(
                                idle_off_minutes = cfg.idle_off_minutes,
                                "User idle — turning off Keyboard LEDs until next input"
                            );
                            let _ = dev.set_side_light_setting(&SideLightSetting {
                                effect: SideLightEffect::Off,
                                speed: 2,
                                brightness: 0,
                                option: 0,
                                dazzle: false,
                                color: Rgb::BLACK,
                            });
                            last_side_color = Some(Rgb::BLACK);
                            was_idle = true;
                        }
                        if last_idle_blank.elapsed() >= Duration::from_millis(500) {
                            if let Err(e) = dev.stream_ram_rgb(&[Rgb::BLACK; RGB_STREAM_SLOTS]) {
                                warn!(error = %e, "HID stream interrupted during idle; reconnecting...");
                                break;
                            }
                            last_idle_blank = Instant::now();
                        }
                        let elapsed = tick_start.elapsed();
                        if elapsed < frame_interval {
                            thread::sleep(frame_interval - elapsed);
                        }
                        continue;
                    } else if was_idle {
                        info!("User activity detected — waking Keyboard LEDs");
                        was_idle = false;
                        last_side_color = None;
                        if let Ok(g) = state.read() {
                            let _ = dev.set_side_light_setting(&g.side_light);
                            if owner == LightingOwnerMode::Hardware {
                                let _ = dev.set_light_setting(&g.main_light);
                            }
                        }
                    }

                    // 6. Compute and stream 60 Hz RAM RGB frame (Opcode 0x0F) if active
                    if owner != LightingOwnerMode::Hardware || has_overlays {
                        if !last_ram_sync_active {
                            if let Err(e) = dev.enter_ram_rgb_sync_mode(4) {
                                warn!(error = %e, "Failed to switch keyboard into ScreenColor (0x0F) sync mode");
                            } else if let Ok(mut g) = state.write() {
                                g.main_light.effect = MainLightEffect::ScreenColor;
                                g.main_light.brightness = 4;
                            }
                            last_ram_sync_active = true;
                        }
                        let t_sec = start_instant.elapsed().as_secs_f32();
                        let mut frame = match owner {
                            LightingOwnerMode::Win11LampArray => {
                                let mut f = [Rgb::BLACK; RGB_STREAM_SLOTS];
                                if let Ok(g) = state.read() {
                                    for i in 0..82 {
                                        let slot = usize::from(g.lamp_to_slot[i]);
                                        if slot < RGB_STREAM_SLOTS {
                                            f[slot] = g.win11_lamps[i];
                                        }
                                    }
                                    // Sync Lamp 82 to Side Lightbar only when color changes
                                    let side_c = g.win11_lamps[82];
                                    if last_side_color != Some(side_c) {
                                        let _ = dev.set_side_light_setting(&SideLightSetting {
                                            effect: if side_c == Rgb::BLACK {
                                                SideLightEffect::Off
                                            } else {
                                                SideLightEffect::AlwaysOn
                                            },
                                            speed: 2,
                                            brightness: 4,
                                            option: 0,
                                            dazzle: false,
                                            color: side_c,
                                        });
                                        last_side_color = Some(side_c);
                                    }
                                }
                                f
                            }
                            LightingOwnerMode::WinAccent => {
                                if last_accent_poll.elapsed() >= Duration::from_secs(3) {
                                    accent_cache = read_windows_accent_color();
                                    last_accent_poll = Instant::now();
                                }
                                let mut f = [Rgb::BLACK; RGB_STREAM_SLOTS];
                                for k in physical_led_keys() {
                                    let slot = usize::from(k.matrix_slot);
                                    if slot < RGB_STREAM_SLOTS {
                                        let wave = ((k.x_um as f32 / CHASSIS_WIDTH_UM as f32)
                                            * TAU
                                            - t_sec * 1.8)
                                            .sin()
                                            * 0.25
                                            + 0.75;
                                        f[slot] = accent_cache.scale((wave * 255.0) as u8);
                                    }
                                }
                                f
                            }
                            LightingOwnerMode::ScreenAmbilight => {
                                let (desk_glow, ambi_active) = ambilight_state
                                    .read()
                                    .map(|s| (s.desk_glow_colors, s.power && s.desk_glow))
                                    .unwrap_or(([Rgb::new(0, 40, 80); 16], true));
                                if !ambi_active {
                                    if last_side_color != Some(Rgb::BLACK) {
                                        let _ = dev.set_side_light_setting(&SideLightSetting {
                                            effect: SideLightEffect::Off,
                                            speed: 2,
                                            brightness: 0,
                                            option: 0,
                                            dazzle: false,
                                            color: Rgb::BLACK,
                                        });
                                        last_side_color = Some(Rgb::BLACK);
                                    }
                                    [Rgb::BLACK; RGB_STREAM_SLOTS]
                                } else {
                                    let mut boosted = [Rgb::BLACK; 16];
                                    let mut sum_r = 0u32;
                                    let mut sum_g = 0u32;
                                    let mut sum_b = 0u32;
                                    for (i, &c) in desk_glow.iter().enumerate() {
                                        let bc = boost_keyboard_ambilight(c);
                                        boosted[i] = bc;
                                        sum_r += u32::from(bc.r);
                                        sum_g += u32::from(bc.g);
                                        sum_b += u32::from(bc.b);
                                    }
                                    let avg_side = Rgb::new(
                                        (sum_r / 16) as u8,
                                        (sum_g / 16) as u8,
                                        (sum_b / 16) as u8,
                                    );
                                    if last_side_sync_at.elapsed() >= Duration::from_millis(250) {
                                        let prev = last_side_color.unwrap_or(Rgb::BLACK);
                                        let delta = (i16::from(avg_side.r) - i16::from(prev.r))
                                            .abs()
                                            + (i16::from(avg_side.g) - i16::from(prev.g)).abs()
                                            + (i16::from(avg_side.b) - i16::from(prev.b)).abs();
                                        if last_side_color.is_none() || delta >= 18 {
                                            let _ =
                                                dev.set_side_light_setting(&SideLightSetting {
                                                    effect: if avg_side == Rgb::BLACK {
                                                        SideLightEffect::Off
                                                    } else {
                                                        SideLightEffect::AlwaysOn
                                                    },
                                                    speed: 2,
                                                    brightness: 4,
                                                    option: 0,
                                                    dazzle: false,
                                                    color: avg_side,
                                                });
                                            last_side_color = Some(avg_side);
                                            last_side_sync_at = Instant::now();
                                        }
                                    }
                                    let mut f = [Rgb::BLACK; RGB_STREAM_SLOTS];
                                    for key in physical_led_keys() {
                                        let slot = usize::from(key.matrix_slot);
                                        if slot < RGB_STREAM_SLOTS {
                                            let col = (((key.x_um as u64) * 16)
                                                / u64::from(CHASSIS_WIDTH_UM))
                                            .min(15)
                                                as usize;
                                            f[slot] = boosted[col];
                                        }
                                    }
                                    f
                                }
                            }
                            LightingOwnerMode::AudioRhythm => {
                                if audio_vis.is_none() {
                                    audio_vis = WasapiAudioVisualizer::try_new();
                                }
                                audio_vis
                                    .as_mut()
                                    .map(|a| a.render_frame(t_sec))
                                    .unwrap_or([Rgb::new(10, 0, 30); RGB_STREAM_SLOTS])
                            }
                            LightingOwnerMode::Hardware => [Rgb::BLACK; RGB_STREAM_SLOTS],
                        };

                        if let Ok(mut g) = state.write() {
                            g.composite_overlays(&mut frame, tick_start);
                        }

                        if let Err(e) = dev.stream_ram_rgb(&frame) {
                            warn!(error = %e, "HID stream interrupted; reconnecting...");
                            break;
                        }
                        for sec in &mut secondary_devs {
                            let _ = sec.stream_ram_rgb(&frame);
                        }
                    } else if last_ram_sync_active || last_side_color.is_some() {
                        // When transitioning from host streaming to hardware/off, clear SRAM with black frame once
                        let _ = dev.stream_ram_rgb(&[Rgb::BLACK; RGB_STREAM_SLOTS]);
                        for sec in &mut secondary_devs {
                            let _ = sec.stream_ram_rgb(&[Rgb::BLACK; RGB_STREAM_SLOTS]);
                        }
                        last_side_color = None;
                        last_ram_sync_active = false;
                        if let Ok(g) = state.read() {
                            if g.main_light.effect != MainLightEffect::ScreenColor {
                                let _ = dev.set_light_setting(&g.main_light);
                                for sec in &mut secondary_devs {
                                    let _ = sec.set_light_setting(&g.main_light);
                                }
                            }
                            let _ = dev.set_side_light_setting(&g.side_light);
                            for sec in &mut secondary_devs {
                                let _ = sec.set_side_light_setting(&g.side_light);
                            }
                        }
                    }

                    let elapsed = tick_start.elapsed();
                    if elapsed < frame_interval {
                        thread::sleep(frame_interval - elapsed);
                    }
                }

                thread::sleep(Duration::from_secs(1));
            }
        })
        .expect("Failed to spawn USB hardware worker");
}

/// Lift keyboard Ambilight brightness & vividness so keycaps glow clearly even in dark scenes.
fn boost_keyboard_ambilight(c: Rgb) -> Rgb {
    if c.r.max(c.g).max(c.b) <= 3 {
        return Rgb::BLACK;
    }
    let lift = |v: u8| -> f32 { (f32::from(v) / 255.0).powf(0.55) * 255.0 };
    let r = lift(c.r);
    let g = lift(c.g);
    let b = lift(c.b);
    let luma = 0.299 * r + 0.587 * g + 0.114 * b;
    let sat = 1.35_f32;
    Rgb::new(
        (luma + (r - luma) * sat).clamp(0.0, 255.0).round() as u8,
        (luma + (g - luma) * sat).clamp(0.0, 255.0).round() as u8,
        (luma + (b - luma) * sat).clamp(0.0, 255.0).round() as u8,
    )
}
