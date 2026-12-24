//! Hardware command dispatchers (RGB, HE magnetism, keymaps, TFT screen) for `gamakay-cli`.

use std::f32::consts::TAU;
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use gamakay_protocol::layout_tk75_iso::{
    CHASSIS_WIDTH_UM, RGB_STREAM_SLOTS, TK75_ISO_KEYS, find_key_by_id, physical_led_keys,
};
use gamakay_protocol::{
    GamakayDevice, HidTransport, KeyAssignment, LightSetting, MainLightEffect, OsMode, PollingRate,
    Rgb, RtcTimestamp, ScreenCard, ScreenSystemInfo, SideLightEffect, SideLightSetting,
};

use crate::cli_args::Commands;
use crate::devices_cmd::{current_utc_or_local_timestamp, handle_info, hsv_rainbow};

pub(crate) fn dispatch_device_command(
    dev: &mut GamakayDevice<HidTransport>,
    command: Commands,
    json: bool,
) -> Result<()> {
    match command {
        Commands::Devices => unreachable!(),
        Commands::Info => handle_info(dev, json)?,

        Commands::Rgb {
            effect,
            color,
            brightness,
            speed,
            dazzle,
            confirm_write,
        } => {
            if let Some(eff_name) = effect {
                if !confirm_write {
                    bail!(
                        "Pass --confirm-write to write new LED settings (Opcode 0x07) to keyboard."
                    );
                }
                let eff = MainLightEffect::from_name(&eff_name)
                    .with_context(|| format!("Unknown main light effect '{eff_name}'"))?;
                let cfg = LightSetting {
                    effect: eff,
                    speed,
                    brightness,
                    option: 0,
                    dazzle,
                    color: Rgb::from_hex(&color)?,
                };
                dev.set_light_setting(&cfg)?;
                println!(
                    "Updated main RGB to {:?} ({})",
                    cfg.effect,
                    cfg.color.to_hex()
                );
            } else {
                let cur = dev.get_light_setting()?;
                println!("{}", serde_json::to_string_pretty(&cur)?);
            }
        }

        Commands::SideRgb {
            effect,
            color,
            brightness,
            speed,
            dazzle,
            confirm_write,
        } => {
            if let Some(eff_name) = effect {
                if !confirm_write {
                    bail!(
                        "Pass --confirm-write to write side-bar settings (Opcode 0x08) to keyboard."
                    );
                }
                let eff = SideLightEffect::from_name(&eff_name)
                    .with_context(|| format!("Unknown side light effect '{eff_name}'"))?;
                let cfg = SideLightSetting {
                    effect: eff,
                    speed,
                    brightness,
                    option: 0,
                    dazzle,
                    color: Rgb::from_hex(&color)?,
                };
                dev.set_side_light_setting(&cfg)?;
                println!(
                    "Updated side lightbar to {:?} ({})",
                    cfg.effect,
                    cfg.color.to_hex()
                );
            } else {
                let cur = dev.get_side_light_setting()?;
                println!("{}", serde_json::to_string_pretty(&cur)?);
            }
        }

        Commands::StreamTest {
            seconds,
            switch_mode,
        } => {
            let _ = dev.read_identity()?;
            let prev_led = if switch_mode {
                let prev = dev.get_light_setting().ok();
                dev.enter_ram_rgb_sync_mode(4)?;
                prev
            } else {
                None
            };

            println!(
                "Streaming 60 FPS RAM RGB rainbow wave via Opcode 0x0F for {seconds}s (zero Flash writes)..."
            );
            let start = Instant::now();
            let mut frames = 0u64;
            while start.elapsed() < Duration::from_secs(seconds) {
                let t = start.elapsed().as_secs_f32();
                let mut buf = [Rgb::BLACK; RGB_STREAM_SLOTS];
                for key in physical_led_keys() {
                    let slot = usize::from(key.matrix_slot);
                    if slot < RGB_STREAM_SLOTS {
                        let phase = (key.x_um as f32 / CHASSIS_WIDTH_UM as f32) * TAU - (t * 3.2);
                        buf[slot] = hsv_rainbow(phase);
                    }
                }
                dev.stream_ram_rgb(&buf)?;
                frames += 1;
                thread::sleep(Duration::from_millis(16));
            }

            if let Some(prev) = prev_led {
                dev.set_light_setting(&prev)?;
            }
            println!("Completed {frames} RAM RGB frames cleanly.");
        }

        Commands::Profile {
            number,
            confirm_write,
        } => {
            if let Some(n) = number {
                if !(1..=4).contains(&n) {
                    bail!("Profile number must be 1..=4");
                }
                if !confirm_write {
                    bail!("Pass --confirm-write to switch onboard profile.");
                }
                dev.set_profile(n - 1)?;
                println!("Switched active profile to Profile {n}.");
            } else {
                let p = dev.get_profile()?;
                println!("Active profile: Profile {} (raw={p})", p + 1);
            }
        }

        Commands::Polling { hz, confirm_write } => {
            if let Some(target_hz) = hz {
                let rate = PollingRate::from_hz(target_hz)
                    .context("Supported polling rates: 125, 250, 500, 1000, 2000, 4000, 8000")?;
                if !confirm_write {
                    bail!("Pass --confirm-write to update polling rate.");
                }
                dev.set_polling_rate(rate)?;
                println!("Polling rate set to {} Hz.", rate.as_hz());
            } else {
                let rate = dev.get_polling_rate()?;
                println!("Current polling rate: {} Hz", rate.as_hz());
            }
        }

        Commands::HeInfo { key } => {
            let _ = dev.read_identity()?;
            let configs = dev.get_all_magnetism_configs()?;
            let filtered: Vec<_> = if let Some(ref q) = key {
                let geom =
                    find_key_by_id(q).with_context(|| format!("Unknown TK75 ISO key '{q}'"))?;
                configs
                    .into_iter()
                    .filter(|c| c.matrix_slot == geom.matrix_slot)
                    .collect()
            } else {
                configs
            };

            if json {
                println!("{}", serde_json::to_string_pretty(&filtered)?);
            } else {
                for c in &filtered {
                    println!(
                        "[Slot {:02}] {:<14} mode={:<10?} RT={:<5} act={:.3}mm rel={:.3}mm rt_p={:.3}mm rt_l={:.3}mm dz={:.3}/{:.3}mm",
                        c.matrix_slot,
                        c.key_id,
                        c.mode,
                        c.rapid_trigger,
                        c.actuation_mm,
                        c.release_mm,
                        c.rt_press_mm,
                        c.rt_lift_mm,
                        c.top_deadzone_mm,
                        c.bottom_deadzone_mm
                    );
                }
            }
        }

        Commands::HeSet {
            key,
            actuation_mm,
            release_mm,
            rt,
            rt_press_mm,
            rt_lift_mm,
            confirm_write,
        } => {
            if !confirm_write {
                bail!("Pass --confirm-write to update Hall-Effect key parameters.");
            }
            let _ = dev.read_identity()?;
            let geom =
                find_key_by_id(&key).with_context(|| format!("Unknown TK75 ISO key '{key}'"))?;
            let mut cfg = gamakay_protocol::KeyMagnetismConfig::default_for_slot(geom.matrix_slot);
            cfg.actuation_mm = actuation_mm;
            cfg.release_mm = release_mm;
            cfg.rapid_trigger = rt;
            cfg.rt_press_mm = rt_press_mm;
            cfg.rt_lift_mm = rt_lift_mm;
            dev.set_single_key_magnetism(&cfg)?;
            println!(
                "Updated {} (slot {}) -> actuation={:.3}mm, RT={} ({:.3}mm/{:.3}mm)",
                geom.id, geom.matrix_slot, actuation_mm, rt, rt_press_mm, rt_lift_mm
            );
        }

        Commands::SnapTap {
            key_a,
            key_b,
            rt,
            confirm_write,
        } => {
            if !confirm_write {
                bail!("Pass --confirm-write to configure Snap-Tap (SOCD) key pair.");
            }
            let a = find_key_by_id(&key_a).with_context(|| format!("Unknown key '{key_a}'"))?;
            let b = find_key_by_id(&key_b).with_context(|| format!("Unknown key '{key_b}'"))?;
            dev.set_snap_tap_pair(a.matrix_slot, b.matrix_slot, rt)?;
            println!(
                "Configured Snap-Tap pair: {} (slot {}) <-> {} (slot {}), RT={rt}",
                a.id, a.matrix_slot, b.id, b.matrix_slot
            );
        }

        Commands::LiveTravel { seconds } => {
            let _ = dev.read_identity()?;
            println!(
                "Polling live Hall-Effect sensor travel for {seconds}s (press keys to inspect)..."
            );
            let start = Instant::now();
            while start.elapsed() < Duration::from_secs(seconds) {
                let samples = dev.read_live_travel_samples()?;
                let active: Vec<_> = samples
                    .into_iter()
                    .filter(|s| s.travel_mm >= 0.05)
                    .collect();
                if !active.is_empty() {
                    let line: Vec<String> = active
                        .iter()
                        .map(|s| format!("{}({}): {:.2}mm", s.key_id, s.label, s.travel_mm))
                        .collect();
                    println!("  Pressed: {}", line.join(" | "));
                }
                thread::sleep(Duration::from_millis(50));
            }
        }

        Commands::KeymapDump { profile, fn_layer } => {
            if !(1..=4).contains(&profile) {
                bail!("Profile must be 1..=4");
            }
            let raw = if fn_layer {
                dev.get_fn_matrix(OsMode::Windows, 0)?
            } else {
                dev.get_key_matrix(profile - 1, 0)?
            };

            for k in &TK75_ISO_KEYS {
                let off = usize::from(k.matrix_slot) * 4;
                let tuple = [raw[off], raw[off + 1], raw[off + 2], raw[off + 3]];
                let parsed = KeyAssignment::from_matrix_bytes(tuple);
                let modified = !fn_layer && tuple != k.default_tuple;
                println!(
                    "[Slot {:02}] {:<16} ({:<9}) -> {:?}{}",
                    k.matrix_slot,
                    k.id,
                    k.label,
                    parsed,
                    if modified { "  [REMAPPED]" } else { "" }
                );
            }
        }

        Commands::BindHaKey {
            key,
            action_id,
            fn_layer,
            profile,
            confirm_write,
        } => {
            if !(1..=32).contains(&action_id) {
                bail!("Home Assistant action_id must be 1..=32 (KC_HA_01..KC_HA_32)");
            }
            if !confirm_write {
                bail!("Pass --confirm-write to write keymap binding.");
            }
            let geom = find_key_by_id(&key).with_context(|| format!("Unknown key '{key}'"))?;
            let assign = KeyAssignment::SmartHomeTrigger { action_id };
            if fn_layer {
                dev.set_single_fn_key(OsMode::Windows, 0, geom.matrix_slot, assign)?;
                println!(
                    "Bound Fn + {} (slot {}) -> KC_HA_{:02}",
                    geom.id, geom.matrix_slot, action_id
                );
            } else {
                dev.set_single_key((profile - 1).min(3), geom.matrix_slot, assign)?;
                println!(
                    "Bound {} (slot {}, Profile {profile}) -> KC_HA_{:02}",
                    geom.id, geom.matrix_slot, action_id
                );
            }
        }

        Commands::ScreenClock {
            year,
            month,
            day,
            hour,
            minute,
            second,
        } => {
            let ts = match (year, month, day, hour, minute, second) {
                (Some(y), Some(mo), Some(d), Some(h), Some(mi), Some(s)) => RtcTimestamp {
                    year: y,
                    month: mo,
                    day: d,
                    hour: h,
                    minute: mi,
                    second: s,
                    date_format: 2,
                },
                _ => current_utc_or_local_timestamp(),
            };
            dev.sync_screen_clock(ts)?;
            println!(
                "Synced TFT RTC clock (RAM-only): {:04}-{:02}-{:02} {:02}:{:02}:{:02}",
                ts.year, ts.month, ts.day, ts.hour, ts.minute, ts.second
            );
        }

        Commands::ScreenSysinfo {
            cpu_pct,
            cpu_temp_c,
            mem_used_gb,
            mem_total_gb,
            disk_free_gb,
            disk_total_gb,
        } => {
            let info = ScreenSystemInfo {
                disk_available_gb: disk_free_gb,
                disk_total_gb,
                mem_used_gb,
                mem_total_gb,
                cpu_usage_pct: cpu_pct,
                cpu_temp_c,
                net_up_gb: 0,
                net_down_gb: 0,
            };
            dev.push_screen_system_info(info)?;
            println!("Pushed system telemetry to TFT screen (RAM-only).");
        }

        Commands::ScreenCard {
            title,
            value,
            subtitle,
            footer,
            accent,
            preview_png,
            upload_slot,
            confirm_flash_write,
        } => {
            let card = ScreenCard {
                title,
                value,
                subtitle,
                footer,
                accent_color: Rgb::from_hex(&accent)?,
                ..ScreenCard::default()
            };
            if let Some(ref p) = preview_png {
                card.save_png_preview(p)?;
                println!("Saved preview PNG to {}", p.display());
            }
            if let Some(slot) = upload_slot {
                if !confirm_flash_write {
                    bail!(
                        "Uploading to TFT slot {slot} writes external SPI Flash (0x25). Pass --confirm-flash-write to proceed."
                    );
                }
                let frame = card.render_rgb565();
                dev.upload_tft_rgb565_frame(slot, 0, 1, 10, &frame)?;
                println!("Uploaded 128x128 RGB565 card to TFT slot {slot}.");
            }
        }

        Commands::Install { .. } | Commands::Uninstall { .. } | Commands::Update { .. } => {
            unreachable!()
        }
    }

    Ok(())
}
