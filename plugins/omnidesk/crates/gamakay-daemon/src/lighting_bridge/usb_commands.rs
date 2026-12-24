//! Command handler for `HardwareCommand` dispatched to the USB HID worker thread.

use super::*;

pub(super) fn handle_hardware_command(
    dev: &mut GamakayDevice<HidTransport>,
    state: &Arc<RwLock<SharedLightingState>>,
    cmd: HardwareCommand,
) {
    match cmd {
        HardwareCommand::SetProfile(p) => {
            if dev.set_profile(p).is_ok()
                && let Ok(mut g) = state.write()
            {
                g.active_profile = p;
            }
        }
        HardwareCommand::SetPollingRate(r) => {
            if dev.set_polling_rate(r).is_ok()
                && let Ok(mut g) = state.write()
            {
                g.polling_hz = r.as_hz();
            }
        }
        HardwareCommand::SetMainLight(l) => {
            if dev.set_light_setting(&l).is_ok()
                && let Ok(mut g) = state.write()
            {
                g.main_light = l;
            }
        }
        HardwareCommand::SetSideLight(s) => {
            if dev.set_side_light_setting(&s).is_ok()
                && let Ok(mut g) = state.write()
            {
                g.side_light = s;
            }
        }
        HardwareCommand::ClearRamFrame => {
            let _ = dev.stream_ram_rgb(&[Rgb::BLACK; RGB_STREAM_SLOTS]);
        }
        HardwareCommand::SyncClock(ts) => {
            let _ = dev.sync_screen_clock(ts);
        }
        HardwareCommand::SetScreenPower(on) => {
            if !on {
                // Screen off: blank black screen frame
                let blank_card = ScreenCard {
                    title: String::new(),
                    value: String::new(),
                    subtitle: String::new(),
                    footer: String::new(),
                    accent_color: Rgb::BLACK,
                    bg_color: Rgb::BLACK,
                };
                let _ = dev.upload_tft_rgb565_frame(0, 0, 1, 10, &blank_card.render_rgb565());
            } else {
                let _ = dev.sync_screen_clock(now_rtc_timestamp());
            }
        }
        HardwareCommand::ResetScreenToClock => {
            let _ = dev.sync_screen_clock(now_rtc_timestamp());
            let m = crate::windows_pc::gather_host_metrics();
            let mem_used = (m.ram_total_gb - m.ram_free_gb).max(0.0).round() as u16;
            let mem_tot = m.ram_total_gb.round() as u16;
            let disk_avail = m.disk_free_gb.round() as u16;
            let disk_tot = m.disk_total_gb.round() as u16;
            let cpu_pct = m.cpu_usage_pct.clamp(0.0, 100.0).round() as u8;
            let temp_c = m.gpu_temp_c.unwrap_or(45.0).clamp(0.0, 120.0).round() as u8;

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
            let _ = dev.push_screen_system_info(info);
        }
        HardwareCommand::UploadScreenCard {
            card,
            slot,
            orientation,
        } => {
            let rgb565 = card.render_rgb565_oriented(orientation);
            if let Err(e) = dev.upload_tft_rgb565_frame(slot, 0, 1, 10, &rgb565) {
                warn!(error = %e, "Failed to upload TFT card");
            }
        }
        HardwareCommand::SetSingleKeyMagnetism(item) => {
            let _ = dev.set_single_key_magnetism(&item);
            if let Ok(mut g) = state.write() {
                if let Some(pos) = g
                    .magnetism_configs
                    .iter()
                    .position(|c| c.matrix_slot == item.matrix_slot)
                {
                    g.magnetism_configs[pos] = item;
                } else {
                    g.magnetism_configs.push(item);
                }
            }
        }
        HardwareCommand::SetAllKeyMagnetism(template) => {
            if let Ok(mut all) = dev.get_all_magnetism_configs() {
                for item in &mut all {
                    item.mode = template.mode;
                    item.rapid_trigger = template.rapid_trigger;
                    item.actuation_mm = template.actuation_mm;
                    item.release_mm = template.release_mm;
                    item.rt_press_mm = template.rt_press_mm;
                    item.rt_lift_mm = template.rt_lift_mm;
                    item.top_deadzone_mm = template.top_deadzone_mm;
                    item.bottom_deadzone_mm = template.bottom_deadzone_mm;
                    let _ = dev.set_single_key_magnetism(item);
                }
                if let Ok(mut g) = state.write() {
                    g.magnetism_configs = all;
                }
            }
        }
        HardwareCommand::BindKeyAction {
            profile,
            fn_layer,
            matrix_slot,
            assignment,
        } => {
            if fn_layer {
                let _ = dev.set_single_fn_key(
                    gamakay_protocol::OsMode::Windows,
                    0,
                    matrix_slot,
                    assignment,
                );
            } else {
                let zero_based = profile.saturating_sub(1).min(3);
                let _ = dev.set_single_key(zero_based, matrix_slot, assignment);
            }
        }
    }
}
