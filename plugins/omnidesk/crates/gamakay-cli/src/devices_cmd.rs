//! Device discovery, target selection, and `info` reporting handlers for `gamakay-cli`.

use std::f32::consts::TAU;

use anyhow::{Context, Result};
use gamakay_protocol::{CoolerMasterRapidI, GamakayDevice, HidTransport, PollingRate, Rgb, RtcTimestamp};

pub(crate) fn handle_devices(json: bool) -> Result<()> {
    let ifaces = HidTransport::enumerate_hid_interfaces()?;
    let mut ry_devices = Vec::new();
    if let Ok(devs) = GamakayDevice::open_all() {
        for mut d in devs {
            if let Ok(id) = d.read_identity() {
                ry_devices.push(id);
            }
        }
    }
    let rapid_i = CoolerMasterRapidI::open().ok().map(|r| {
        let probe = r.probe_vendor_interface();
        (r.identity().clone(), probe)
    });

    // Diagnostic probe for 0x3151:0x4011
    let api = hidapi::HidApi::new()?;
    let akko_dongle_info = api.device_list().find(|d| {
        d.vendor_id() == 0x3151
            && d.product_id() == 0x4011
            && d.usage_page() == 0xFFFF
            && d.usage() == 0x0002
    });
    let akko_dongle_diag = akko_dongle_info.and_then(|info| {
        if let Ok(dev) = info.open_device(&api) {
            // Try F7
            let mut f7_req = [0u8; 65];
            f7_req[0] = 0x00;
            f7_req[1] = 0xF7;
            let _ = dev.send_feature_report(&f7_req);
            let mut f7_resp = [0u8; 65];
            let f7_res = dev.get_feature_report(&mut f7_resp);

            // Try 8F (USB identity query)
            let mut req8f = [0u8; 65];
            req8f[0] = 0x00;
            req8f[1] = 0x8F;
            gamakay_protocol::transport::apply_checksum(
                (&mut req8f[1..65]).try_into().unwrap(),
                gamakay_protocol::ChecksumKind::Bit7,
            );
            let _ = dev.send_feature_report(&req8f);
            std::thread::sleep(std::time::Duration::from_millis(20));
            let mut resp8f = [0u8; 65];
            let res8f = dev.get_feature_report(&mut resp8f);

            Some(format!(
                "F7 len={:?} byte0=0x{:02X} byte1(bat)={} byte6(paired)=0x{:02X} | 8F len={:?} byte0=0x{:02X} dev_id=0x{:02X}{:02X}{:02X}{:02X}",
                f7_res.as_ref().ok(),
                f7_resp[1],
                f7_resp[2],
                f7_resp[7],
                res8f.as_ref().ok(),
                resp8f[1],
                resp8f[5],
                resp8f[4],
                resp8f[3],
                resp8f[2]
            ))
        } else {
            Some("Failed to open HID device".to_string())
        }
    });

    if json {
        let doc = serde_json::json!({
            "ry_devices": ry_devices,
            "rapid_i": rapid_i.as_ref().map(|(id, probe)| serde_json::json!({
                "identity": id,
                "vendor_probe": probe,
            })),
            "hid_interfaces": ifaces,
        });
        println!("{}", serde_json::to_string_pretty(&doc)?);
    } else {
        println!("=== Connected OmniDesk Keyboards ===");
        if ry_devices.is_empty() && rapid_i.is_none() {
            println!("No supported keyboards detected.");
        }
        for id in &ry_devices {
            println!(
                "- [RY5088/Akko] {} (VID:0x{:04X} PID:0x{:04X} dev_id={} mode={:?} battery={}% online={})",
                id.model_name, id.vid, id.pid, id.dev_id, id.connection_mode, id.battery_pct, id.is_online
            );
        }
        if let Some((id, probe)) = &rapid_i {
            println!(
                "- [CoolerMaster] {} (VID:0x{:04X} PID:0x{:04X} fw={} vendor_hid={} feat={:?})",
                id.product_string, id.vid, id.pid, id.firmware_version, id.vendor_hid_available, probe.feature_report_hex
            );
        }
        println!("\n=== Vendor HID Interfaces (0x3151 / 0x2516) ===");
        for i in &ifaces {
            println!(
                "  0x{:04X}:0x{:04X} MI_{:02} UP=0x{:04X} U=0x{:04X} rev=0x{:04X} prod={:?}",
                i.vid, i.pid, i.interface_number, i.usage_page, i.usage, i.release_number, i.product
            );
        }
        if let Some(ref diag) = akko_dongle_diag {
            println!("\n[Akko 5075 Probe] {}", diag);
        }
        if ry_devices.is_empty()
            && ifaces
                .iter()
                .any(|i| i.vid == 0x3151 && i.usage_page == 0xFFFF && i.usage == 0x0002)
        {
            println!(
                "\n[Hint] 0x3151 dongle/device found on 0xFFFF:0x0002, but keyboard reported offline/asleep or did not reply to 0xF7/0x8F (check Fn+Y / USB switch)."
            );
        }
    }
    Ok(())
}

pub(crate) fn handle_rapid_info(json: bool) -> Result<()> {
    let rapid = CoolerMasterRapidI::open().context("CM Storm QuickFire Rapid-i not found")?;
    let probe = rapid.probe_vendor_interface();
    if json {
        println!(
            "{}",
            serde_json::to_string_pretty(&serde_json::json!({
                "identity": rapid.identity(),
                "vendor_probe": probe,
            }))?
        );
    } else {
        let id = rapid.identity();
        println!("=== CM Storm QuickFire Rapid-i Report ===");
        println!("Model:             {}", id.product_string);
        println!("USB VID:PID:       0x{:04X}:0x{:04X}", id.vid, id.pid);
        println!(
            "Firmware Version:  {} (REV_0x{:04X})",
            id.firmware_version, id.release_number
        );
        println!("Vendor HID (FF00): {}", id.vendor_hid_available);
        println!("Feature Probe:     {:?}", probe.feature_report_hex);
    }
    Ok(())
}

pub(crate) fn open_target_device(filter: Option<&str>) -> Result<GamakayDevice<HidTransport>> {
    if let Some(filter) = filter {
        let needle = filter.to_ascii_lowercase();
        let mut all =
            GamakayDevice::open_all().context("Failed to enumerate RY5088/Akko keyboards")?;
        let mut matched = None;
        for mut candidate in all.drain(..) {
            if let Ok(id) = candidate.read_identity() {
                let hay = format!(
                    "{} {:04x} {:04x} {} {}",
                    id.model_name,
                    id.vid,
                    id.pid,
                    id.dev_id,
                    id.product_string.as_deref().unwrap_or("")
                )
                .to_ascii_lowercase();
                if hay.contains(&needle) {
                    matched = Some(candidate);
                    break;
                }
            }
        }
        matched.with_context(|| {
            format!("No connected RY5088/Akko keyboard matched --device '{filter}'")
        })
    } else {
        GamakayDevice::open().context("Failed to open GamaKay/Akko RY5088 keyboard")
    }
}

pub(crate) fn handle_info(dev: &mut GamakayDevice<HidTransport>, json: bool) -> Result<()> {
    let id = dev.read_identity()?;
    let profile = dev.get_profile().ok();
    let polling = dev.get_polling_rate().ok().map(PollingRate::as_hz);
    let debounce_ms = dev.get_debounce_ms().ok();
    let kb_opts = dev.get_keyboard_options().ok();
    let sleep = dev.get_sleep_timers().ok();
    let main_led = dev.get_light_setting().ok();
    let side_led = dev.get_side_light_setting().ok();

    if json {
        let doc = serde_json::json!({
            "identity": id,
            "active_profile": profile.map(|p| p + 1),
            "polling_hz": polling,
            "debounce_ms": debounce_ms,
            "keyboard_options": kb_opts,
            "sleep_timers": sleep,
            "main_lighting": main_led,
            "side_lighting": side_led,
        });
        println!("{}", serde_json::to_string_pretty(&doc)?);
    } else {
        println!("=== GamaKay OpenSoft Device Report ===");
        println!(
            "Model:             {} (dev_id={})",
            id.model_name, id.dev_id
        );
        println!("USB VID:PID:       0x{:04X}:0x{:04X}", id.vid, id.pid);
        if let Some(ref prod) = id.product_string {
            println!("Product String:    {prod}");
        }
        println!(
            "Connection:        {:?} (online={})",
            id.connection_mode, id.is_online
        );
        println!("Battery:           {}%", id.battery_pct);
        println!(
            "USB FW Version:    0x{:04X} (V{:03}, step={} um)",
            id.usb_version,
            id.usb_version,
            1000 / gamakay_protocol::travel_multiplier(id.usb_version, id.rf_version)
        );
        println!(
            "RF FW Version:     {:?}",
            id.rf_version.map(|v| format!("0x{v:04X}"))
        );
        println!(
            "OLED / Flash Ver:  {:?} / {:?}",
            id.oled_version, id.flash_version
        );
        println!("Matrix LED Ver:    {:?}", id.mled_version);
        println!("RAM Light Sync:    {}", id.supports_light_sync);
        if let Some(p) = profile {
            println!("Active Profile:    {} (raw={p})", p + 1);
        }
        if let Some(hz) = polling {
            println!("Polling Rate:      {hz} Hz");
        }
        if let Some(db) = debounce_ms {
            println!("Debounce:          {db} ms");
        }
        if let Some(opts) = kb_opts {
            println!(
                "KB Options:        OS={:?}, FnLayer={}, AntiMistouch={}, RTStab={}ms, WASDSwap={}",
                opts.os_mode,
                opts.fn_layer,
                opts.anti_mistouch,
                opts.rt_stability_ms,
                opts.wasd_arrow_swap
            );
        }
        if let Some(led) = main_led {
            println!(
                "Main RGB:          {:?}, bright={}/4, speed={}/4, color={}, dazzle={}",
                led.effect,
                led.brightness,
                led.speed,
                led.color.to_hex(),
                led.dazzle
            );
        }
        if let Some(sled) = side_led {
            println!(
                "Side Bar RGB:      {:?}, bright={}/4, speed={}/4, color={}, dazzle={}",
                sled.effect,
                sled.brightness,
                sled.speed,
                sled.color.to_hex(),
                sled.dazzle
            );
        }
    }
    Ok(())
}

pub(crate) fn hsv_rainbow(rad: f32) -> Rgb {
    let r = ((rad.sin() * 0.5 + 0.5) * 255.0) as u8;
    let g = (((rad + TAU / 3.0).sin() * 0.5 + 0.5) * 255.0) as u8;
    let b = (((rad + 2.0 * TAU / 3.0).sin() * 0.5 + 0.5) * 255.0) as u8;
    Rgb::new(r, g, b)
}

pub(crate) fn current_utc_or_local_timestamp() -> RtcTimestamp {
    RtcTimestamp::now_local()
}
