//! Unified Ambilight background worker loop (60 Hz).

use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use gamakay_protocol::Rgb;
use tracing::{info, warn};

use crate::config::AmbilightConfig;

use super::dxgi::DxgiScreenCapture;
use super::gdi::GdiScreenCapture;
use super::state::{current_solar_schedule, AmbilightMode, AmbilightRuntimeState};
use super::streamer::AdalightStreamer;
use super::worker_effects::{
    apply_spatial_halo, apply_temporal_smoothing, is_secure_desktop_active,
    post_process_sampled_leds, render_audio_rhythm, render_rainbow, sync_case_lighting,
};

/// Spawn the unified Ambilight worker thread that acquires DXGI screen frames,
/// feeds the WS2812B strip over the configured serial port at 60 FPS, and populates the Hybrid Desk Glow buffer.
pub fn spawn_ambilight_worker(
    cfg: AmbilightConfig,
    idle_off_minutes: u32,
    state: Arc<RwLock<AmbilightRuntimeState>>,
    lighting_state: Arc<RwLock<crate::lighting_bridge::SharedLightingState>>,
) {
    if !cfg.enabled {
        info!("Ambilight worker disabled in configuration");
        return;
    }

    thread::Builder::new()
        .name("ambilight-worker".into())
        .spawn(move || {
            let mut streamer = AdalightStreamer::new(
                &cfg.serial_port,
                cfg.baud_rate,
                cfg.led_count,
                &cfg.color_order,
            );
            let _ = streamer.try_connect();

            let mut dxgi: Option<DxgiScreenCapture> = None;
            let mut gdi: Option<GdiScreenCapture> = None;
            let mut audio_vis: Option<crate::lighting_bridge::WasapiAudioVisualizer> = None;
            let frame_duration = Duration::from_millis(16); // ~60 Hz
            let anim_epoch = Instant::now();
            let mut accent_cache = crate::lighting_bridge::read_windows_accent_color();
            let mut last_accent_poll = Instant::now();
            let mut last_hw_fx: Option<(u8, u8)> = None;
            let mut smoothed_colors = vec![Rgb::BLACK; cfg.led_count];
            let mut raw_sampled_leds = vec![Rgb::BLACK; cfg.led_count];
            let mut raw_desk_glow = [Rgb::BLACK; 16];
            let mut last_case_update = Instant::now();
            let mut last_case_rgb = Rgb::BLACK;
            let mut last_dxgi_try = Instant::now() - Duration::from_secs(10);

            // Sync standby and solar schedule settings from omnidesk.toml into runtime state
            let initial_solar = current_solar_schedule(cfg.standby_brightness);
            if let Ok(mut s) = state.write() {
                s.standby_mode = cfg.standby_mode.clone();
                s.standby_color =
                    parse_hex_rgb(&cfg.standby_color).unwrap_or(Rgb::new(255, 255, 255));
                s.standby_brightness = cfg.standby_brightness;
                s.standby_timeout_sec = cfg.standby_timeout_sec.max(1);
                s.standby_time_adaptive = cfg.standby_time_adaptive;
                s.daylight_auto_schedule = cfg.daylight_auto_schedule;
                s.boot_mode = cfg.boot_mode.clone();
                s.reverse_order = cfg.reverse_order;
                s.over_brighten = cfg.over_brighten;
                s.luminosity_threshold = cfg.luminosity_threshold;
                s.pending_standby_sync = true;
                if cfg.daylight_auto_schedule {
                    s.power = !initial_solar.is_daylight;
                }
            }
            let mut last_solar_check = Instant::now();
            let mut last_is_daylight = initial_solar.is_daylight;
            let mut last_synced_sb_bri: Option<u8> = None;
            let mut capture_blocked_since: Option<Instant> = None;
            let mut was_idle = false;
            // Always start at 0% and fade in smoothly after Arduino bootloader warmup
            let mut smooth_brightness: f32 = 0.0;

            loop {
                let start_time = Instant::now();
                let check_solar_now = last_solar_check.elapsed() >= Duration::from_secs(10);
                if check_solar_now {
                    last_solar_check = Instant::now();
                }

                let (
                    power,
                    mode,
                    brightness,
                    gamma,
                    smoothness,
                    case_sync,
                    case_power,
                    moodlight_color,
                    identify_active,
                    standby_sync_payload,
                    notify_active,
                    black_bar_removal,
                    reverse_order,
                    over_brighten,
                    luminosity_threshold,
                ) = {
                    let mut s = state.write().expect("ambilight state lock");
                    let solar = current_solar_schedule(s.standby_brightness);
                    if check_solar_now {
                        if s.daylight_auto_schedule && solar.is_daylight != last_is_daylight {
                            s.power = !solar.is_daylight;
                        }
                        last_is_daylight = solar.is_daylight;
                    }
                    let effective_sb_bri = if s.standby_time_adaptive {
                        solar.adaptive_standby_brightness
                    } else {
                        s.standby_brightness
                    };
                    let adaptive_bri_changed =
                        s.standby_time_adaptive && last_synced_sb_bri != Some(effective_sb_bri);

                    let identifying = s.identify_until.is_some_and(|until| Instant::now() < until);
                    let standby_sync_payload = if s.pending_standby_sync || adaptive_bri_changed {
                        s.pending_standby_sync = false;
                        last_synced_sb_bri = Some(effective_sb_bri);
                        Some((
                            s.standby_mode.clone(),
                            s.standby_color,
                            effective_sb_bri,
                            s.standby_timeout_sec.max(1),
                            s.boot_mode.clone(),
                        ))
                    } else {
                        None
                    };
                    let notify_active = s.notify_overlay.and_then(|(c, until, top_only)| {
                        if Instant::now() < until {
                            Some((c, until, top_only))
                        } else {
                            None
                        }
                    });
                    if notify_active.is_none() {
                        s.notify_overlay = None;
                    }
                    let black_bar_removal = s.black_bar_removal;
                    let reverse_order = s.reverse_order;
                    let over_brighten = s.over_brighten;
                    let luminosity_threshold = s.luminosity_threshold;
                    (
                        s.power,
                        s.mode,
                        s.brightness,
                        s.gamma,
                        s.smoothness,
                        s.case_sync,
                        s.case_power,
                        s.moodlight_color,
                        identifying,
                        standby_sync_payload,
                        notify_active,
                        black_bar_removal,
                        reverse_order,
                        over_brighten,
                        luminosity_threshold,
                    )
                };

                let idle_active = crate::windows_pc::is_user_idle(idle_off_minutes);
                if idle_active != was_idle {
                    if idle_active {
                        info!(
                            idle_off_minutes,
                            "User idle — auto-off Ambilight & PC Case LEDs until next input"
                        );
                    } else {
                        info!("User activity detected — waking Ambilight & PC Case LEDs");
                        last_case_rgb = Rgb::BLACK;
                        last_case_update = Instant::now() - Duration::from_secs(10);
                    }
                    was_idle = idle_active;
                }
                let power = power && !idle_active;
                let case_power = case_power && !idle_active;

                if let Some((sb_mode, sb_color, sb_bri, sb_timeout, boot_mode)) =
                    standby_sync_payload
                {
                    let map_mode = |m: &str| -> u8 {
                        match m {
                            "warm_ambient" => 1,
                            "breathing" => 2,
                            "rainbow" => 3,
                            "static_color" => 4,
                            "fire" => 5,
                            "ocean" => 6,
                            "confetti" => 7,
                            _ => 0,
                        }
                    };
                    let sb_id = map_mode(&sb_mode);
                    let boot_id = map_mode(&boot_mode);
                    streamer.send_odc(2, sb_id, 140, sb_bri);
                    streamer.send_odc(4, sb_color.r, sb_color.g, sb_color.b);
                    streamer.send_odc(5, sb_timeout, 0, 0);
                    streamer.send_odc(6, boot_id, 0, 0);
                }

                let target_bri = if power { f32::from(brightness) } else { 0.0 };
                smooth_brightness += (target_bri - smooth_brightness) * 0.09;
                if (target_bri - smooth_brightness).abs() < 0.35 {
                    smooth_brightness = target_bri;
                }
                let effective_bri_pct = smooth_brightness.round().clamp(0.0, 100.0) as u8;

                if identify_active {
                    last_hw_fx = None;
                    // Visual identification: pulsating rainbow wave across the strip
                    let t = anim_epoch.elapsed().as_secs_f32() * 6.0;
                    for (i, c) in smoothed_colors.iter_mut().enumerate() {
                        let phase = t + (i as f32 * 0.12);
                        let r = ((phase.sin() * 0.5 + 0.5) * 255.0) as u8;
                        let g = (((phase + 2.09).sin() * 0.5 + 0.5) * 255.0) as u8;
                        let b = (((phase + 4.18).sin() * 0.5 + 0.5) * 255.0) as u8;
                        *c = Rgb::new(r, g, b);
                    }
                    let _ = streamer.send_frame(&smoothed_colors, 100, 1.0);
                } else if !power {
                    if last_hw_fx.is_some() {
                        streamer.send_odc(1, 0, 0, 0);
                        last_hw_fx = None;
                    }
                    // Smooth fade-out on Power Off
                    for c in &mut smoothed_colors {
                        c.r = (f32::from(c.r) * 0.88).floor() as u8;
                        c.g = (f32::from(c.g) * 0.88).floor() as u8;
                        c.b = (f32::from(c.b) * 0.88).floor() as u8;
                    }
                    let _ = streamer.send_frame(&smoothed_colors, effective_bri_pct, gamma);
                } else if let Some(fx_id) = mode.hw_fx_id() {
                    let bri_u8 = ((u16::from(effective_bri_pct) * 255) / 100) as u8;
                    if last_hw_fx != Some((fx_id, bri_u8)) {
                        streamer.send_odc(1, fx_id, bri_u8, 140);
                        last_hw_fx = Some((fx_id, bri_u8));
                    }
                    // Populate keyboard desk_glow_colors for hardware-offloaded Arduino effects
                    let t = anim_epoch.elapsed().as_secs_f32();
                    if let Ok(mut s) = state.write() {
                        for (col, g_px) in s.desk_glow_colors.iter_mut().enumerate() {
                            let p = t * 2.2 + (col as f32 * 0.45);
                            *g_px = match mode {
                                AmbilightMode::HwFire => Rgb::new(
                                    (210.0 + 45.0 * p.sin()) as u8,
                                    (55.0 + 50.0 * (p * 1.3).sin().abs()) as u8,
                                    (8.0 + 14.0 * (p * 0.7).cos().abs()) as u8,
                                ),
                                AmbilightMode::HwOcean => Rgb::new(
                                    (10.0 + 25.0 * p.sin().abs()) as u8,
                                    (120.0 + 80.0 * (p * 0.9).sin()) as u8,
                                    (190.0 + 65.0 * (p * 0.7).cos()) as u8,
                                ),
                                _ => Rgb::new(
                                    ((p.sin() * 0.5 + 0.5) * 255.0) as u8,
                                    (((p + 2.09).sin() * 0.5 + 0.5) * 255.0) as u8,
                                    (((p + 4.18).sin() * 0.5 + 0.5) * 255.0) as u8,
                                ),
                            };
                        }
                    }
                } else {
                    if last_hw_fx.is_some() {
                        streamer.send_odc(1, 0, 0, 0);
                        last_hw_fx = None;
                    }
                    if last_accent_poll.elapsed() >= Duration::from_secs(2) {
                        accent_cache = crate::lighting_bridge::read_windows_accent_color();
                        last_accent_poll = Instant::now();
                    }

                    let target_colors = match mode {
                        AmbilightMode::ScreenMirror => {
                            let now = Instant::now();
                            let mut ok = false;
                            if !is_secure_desktop_active() {
                                if dxgi.is_none()
                                    && now.duration_since(last_dxgi_try)
                                        >= Duration::from_millis(if gdi.is_some() { 5000 } else { 1000 })
                                {
                                    last_dxgi_try = now;
                                    dxgi = DxgiScreenCapture::try_new();
                                    if dxgi.is_some() {
                                        gdi = None;
                                    } else if gdi.is_none() {
                                        gdi = GdiScreenCapture::try_new();
                                    }
                                }
                                if let Some(ref mut cap) = dxgi {
                                    if cap.capture_edges_and_glow(
                                        cfg.left_count,
                                        cfg.top_count,
                                        cfg.right_count,
                                        &mut raw_sampled_leds,
                                        &mut raw_desk_glow,
                                        black_bar_removal,
                                    ) {
                                        ok = true;
                                    } else {
                                        dxgi = None;
                                        last_dxgi_try = now;
                                        if gdi.is_none() {
                                            gdi = GdiScreenCapture::try_new();
                                        }
                                    }
                                }
                                if !ok && let Some(ref mut cap) = gdi {
                                    if cap.capture_edges_and_glow(
                                        cfg.left_count,
                                        cfg.top_count,
                                        cfg.right_count,
                                        &mut raw_sampled_leds,
                                        &mut raw_desk_glow,
                                        black_bar_removal,
                                    ) {
                                        ok = true;
                                    } else {
                                        gdi = None;
                                    }
                                }
                            }

                            if ok {
                                capture_blocked_since = None;
                                let processed = post_process_sampled_leds(
                                    &raw_sampled_leds,
                                    reverse_order,
                                    over_brighten,
                                    luminosity_threshold,
                                );
                                if let Ok(mut s) = state.write() {
                                    s.led_colors.copy_from_slice(&processed);
                                    s.desk_glow_colors.copy_from_slice(&raw_desk_glow);
                                }
                                processed
                            } else {
                                // Secure Desktop (UAC prompt) or Lock Screen blocks DXGI/GDI capture.
                                // Hold the last frame seamlessly during short UAC prompts (<5s),
                                // then gently dim down if the screen remains locked longer.
                                let blocked_for = capture_blocked_since
                                    .get_or_insert_with(Instant::now)
                                    .elapsed();
                                if blocked_for < Duration::from_secs(5) {
                                    smoothed_colors.clone()
                                } else {
                                    vec![Rgb::BLACK; cfg.led_count]
                                }
                            }
                        }
                        AmbilightMode::Moodlight => {
                            let out = vec![moodlight_color; cfg.led_count];
                            if let Ok(mut s) = state.write() {
                                s.desk_glow_colors.fill(moodlight_color);
                                s.led_colors.copy_from_slice(&out);
                            }
                            out
                        }
                        AmbilightMode::Rainbow => {
                            let (rainbow, glow) = render_rainbow(cfg.led_count, anim_epoch);
                            if let Ok(mut s) = state.write() {
                                s.desk_glow_colors.copy_from_slice(&glow);
                                s.led_colors.copy_from_slice(&rainbow);
                            }
                            rainbow
                        }
                        AmbilightMode::Win11LampArray => {
                            let (lamps, autonomous) = lighting_state
                                .read()
                                .map(|g| (g.win11_lamps, g.win11_autonomous))
                                .unwrap_or(([Rgb::BLACK; 83], true));
                            let has_active_lamps =
                                !autonomous && lamps.iter().any(|c| *c != Rgb::BLACK);
                            if has_active_lamps {
                                let mut mapped = vec![Rgb::BLACK; cfg.led_count];
                                let n = cfg.led_count.max(1);
                                for (i, c) in mapped.iter_mut().enumerate() {
                                    let lamp_idx = (i * 82) / n;
                                    *c = lamps[lamp_idx.min(81)];
                                }
                                if let Ok(mut s) = state.write() {
                                    for (col, g_px) in s.desk_glow_colors.iter_mut().enumerate() {
                                        *g_px = lamps[64 + (col % 16)];
                                    }
                                    s.led_colors.copy_from_slice(&mapped);
                                }
                                mapped
                            } else {
                                vec![accent_cache; cfg.led_count]
                            }
                        }
                        AmbilightMode::WinAccent => {
                            let out = vec![accent_cache; cfg.led_count];
                            if let Ok(mut s) = state.write() {
                                s.desk_glow_colors.fill(accent_cache);
                                s.led_colors.copy_from_slice(&out);
                            }
                            out
                        }
                        AmbilightMode::AudioRhythm => {
                            if audio_vis.is_none() {
                                audio_vis =
                                    crate::lighting_bridge::WasapiAudioVisualizer::try_new();
                            }
                            let t = anim_epoch.elapsed().as_secs_f32();
                            let bands = audio_vis
                                .as_mut()
                                .map(|v| v.sample_bands(t))
                                .unwrap_or([0.15; 16]);
                            let (out, glow) = render_audio_rhythm(cfg.led_count, t, bands);
                            if let Ok(mut s) = state.write() {
                                s.desk_glow_colors.copy_from_slice(&glow);
                                s.led_colors.copy_from_slice(&out);
                            }
                            out
                        }
                        AmbilightMode::HwFire
                        | AmbilightMode::HwOcean
                        | AmbilightMode::HwConfetti => {
                            vec![Rgb::BLACK; cfg.led_count]
                        }
                    };

                    let spatial_targets = apply_spatial_halo(mode, target_colors);
                    apply_temporal_smoothing(&mut smoothed_colors, &spatial_targets, smoothness);

                    if let Some((nc, _until, top_only)) = notify_active {
                        let pulse =
                            (anim_epoch.elapsed().as_secs_f32() * std::f32::consts::TAU * 2.5)
                                .sin()
                                * 0.4
                                + 0.6;
                        let mut tx_frame = smoothed_colors.clone();
                        let start_idx = if top_only { cfg.left_count } else { 0 };
                        let end_idx = if top_only {
                            (cfg.left_count + cfg.top_count).min(tx_frame.len())
                        } else {
                            tx_frame.len()
                        };
                        for px in &mut tx_frame[start_idx..end_idx] {
                            *px = Rgb::new(
                                (f32::from(nc.r) * pulse + f32::from(px.r) * (1.0 - pulse)).round()
                                    as u8,
                                (f32::from(nc.g) * pulse + f32::from(px.g) * (1.0 - pulse)).round()
                                    as u8,
                                (f32::from(nc.b) * pulse + f32::from(px.b) * (1.0 - pulse)).round()
                                    as u8,
                            );
                        }
                        let _ = streamer.send_frame(&tx_frame, effective_bri_pct, gamma);
                    } else {
                        let _ = streamer.send_frame(&smoothed_colors, effective_bri_pct, gamma);
                       sync_case_lighting(
                        power, case_power, case_sync, cfg.left_count,
                        &smoothed_colors, &mut last_case_rgb, &mut last_case_update, &state,
                    );
                  }
                }

                let elapsed = start_time.elapsed();
                if elapsed < frame_duration {
                    thread::sleep(frame_duration - elapsed);
                }
            }
        })
        .expect("Failed to spawn ambilight worker");
}
