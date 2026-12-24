use gamakay_protocol::{MainLightEffect, SideLightEffect};
use rumqttc::{AsyncClient, QoS};
use serde_json::json;

use super::ApiContext;

pub(super) async fn publish_full_mqtt_state(ctx: &ApiContext, client: &AsyncClient, base: &str) {
    let (owner, prof, hz, bat, usb_ver, fw_ver, msg, main_cfg, side_cfg, date_fmt) = {
        let g = ctx.state.read().expect("state lock");
        let (bat, usb_ver, fw_ver) = match g.last_identity {
            Some(ref id) => {
                let rel = if id.usb_version == 0x0506 {
                    "1.29"
                } else if id.usb_version == 0x0503 {
                    "1.26"
                } else {
                    "1.29"
                };
                (
                    id.battery_pct,
                    format!("0x{:04X}", id.usb_version),
                    format!("{rel} (0x{:04X})", id.usb_version),
                )
            }
            None => (100, String::from("0x0506"), String::from("1.29 (0x0506)")),
        };
        (
            g.effective_owner().as_str().to_owned(),
            g.active_profile + 1,
            g.polling_hz,
            bat,
            usb_ver,
            fw_ver,
            g.last_screen_message.clone(),
            g.main_light,
            g.side_light,
            g.tft_date_format.clone(),
        )
    };

    let main_on = owner != "hardware" || main_cfg.effect != MainLightEffect::Off;
    let main_eff = if owner != "hardware" {
        owner.clone()
    } else {
        serde_json::to_value(main_cfg.effect)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_else(|| String::from("always_on"))
    };
    let main_json = json!({
        "state": if main_on { "ON" } else { "OFF" },
        "color_mode": "rgb",
        "brightness": ((u16::from(main_cfg.brightness.min(4)) * 255) / 4) as u8,
        "color": { "r": main_cfg.color.r, "g": main_cfg.color.g, "b": main_cfg.color.b },
        "effect": main_eff,
    });

    let side_eff = serde_json::to_value(side_cfg.effect)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_else(|| String::from("wave"));
    let side_json = json!({
        "state": if side_cfg.effect != SideLightEffect::Off { "ON" } else { "OFF" },
        "color_mode": "rgb",
        "brightness": ((u16::from(side_cfg.brightness.min(4)) * 255) / 4) as u8,
        "color": { "r": side_cfg.color.r, "g": side_cfg.color.g, "b": side_cfg.color.b },
        "effect": side_eff,
    });

    let overlay_json = json!({
        "state": "OFF",
        "color_mode": "rgb",
        "brightness": 255,
        "color": { "r": 255, "g": 40, "b": 0 },
        "effect": "pulse",
    });

    let (akko_online, akko_bat, akko_conn, rapid_online, rapid_ver) = {
        let g = ctx.state.read().expect("state lock");
        let akko = g.connected_keyboards.iter().find(|k| {
            let m = k.model_name.to_ascii_lowercase();
            m.contains("akko")
                || m.contains("5075")
                || k.id.contains("akko")
                || (k.vid == 0x3151 && (k.pid == 0x4011 || k.pid == 0x4013 || k.pid == 0x4015 || k.pid == 0x5002))
        });
        let rapid = g.connected_keyboards.iter().find(|k| {
            let m = k.model_name.to_ascii_lowercase();
            m.contains("rapid") || (k.vid == 0x2516 && k.pid == 0x0020)
        });
        (
            akko.map(|k| k.online).unwrap_or(false),
            akko.and_then(|k| k.battery_pct).unwrap_or(100),
            akko.map(|k| k.connection_mode.clone()).unwrap_or_else(|| String::from("Disconnected")),
            rapid.map(|k| k.online).unwrap_or(false),
            rapid.map(|k| k.firmware_version.clone()).unwrap_or_else(|| String::from("v1.22")),
        )
    };

    let pairs = [
        (format!("{base}/main_rgb/state"), main_json.to_string()),
        (format!("{base}/side_bar/state"), side_json.to_string()),
        (
            format!("{base}/alert_overlay/state"),
            overlay_json.to_string(),
        ),
        (format!("{base}/owner/state"), owner),
        (format!("{base}/profile/state"), format!("Profile {prof}")),
        (format!("{base}/polling/state"), format!("{hz} Hz")),
        (format!("{base}/battery/state"), bat.to_string()),
        (
            format!("{base}/screen_message/state"),
            if msg.is_empty() {
                String::from("Clock Active")
            } else {
                msg
            },
        ),
        (
            format!("{base}/main_speed/state"),
            (5u8.saturating_sub(main_cfg.speed.min(4))).to_string(),
        ),
        (
            format!("{base}/side_speed/state"),
            (5u8.saturating_sub(side_cfg.speed.min(4))).to_string(),
        ),
        (format!("{base}/tft_date_format/state"), date_fmt),
        (
            format!("{base}/screen_card_title/state"),
            String::from("Home Assistant"),
        ),
        (
            format!("{base}/screen_card_value/state"),
            String::from("Ready"),
        ),
        (
            format!("{base}/screen_card_subtitle/state"),
            String::from("Connected"),
        ),
        (
            format!("{base}/screen_card_footer/state"),
            String::from("gaming-pc"),
        ),
        (format!("{base}/screen_power/state"), String::from("ON")),
        (format!("{base}/akko/online/state"), if akko_online { "ON".to_string() } else { "OFF".to_string() }),
        (format!("{base}/akko/battery/state"), akko_bat.to_string()),
        (format!("{base}/akko/connection/state"), akko_conn),
        (format!("{base}/rapid_i/online/state"), if rapid_online { "ON".to_string() } else { "OFF".to_string() }),
        (format!("{base}/rapid_i/firmware/state"), rapid_ver),
    ];

    for (topic, val) in pairs {
        let _ = client.publish(topic, QoS::AtLeastOnce, true, val).await;
    }

    // Publish daemon software attributes to Home Assistant entities
    let attributes_json = json!({
        "pc_software_version": format!("{} (GAMAKAY v4 3.2.16 parity)", env!("CARGO_PKG_VERSION")),
        "daemon_version": env!("CARGO_PKG_VERSION"),
        "vendor_driver_compat": "3.2.16",
        "host": "workstation.local",
        "hardware_model": "GamaKay TK75 HE V2 ISO",
        "keyboard_firmware": fw_ver,
        "usb_version_hex": usb_ver,
        "mcu": "Artery Tek AT32F405 (RY5088)",
        "rf_mcu": "Panchip PAN1080",
        "polling_rate": format!("{hz} Hz"),
        "hall_sensor_resolution": "0.005 mm (multiplier 200)",
        "hardware_tested": true,
        "universal_support": "All GamaKay & RongYuan RY5088 models"
    });
    let _ = client
        .publish(
            format!("{base}/battery/attributes"),
            QoS::AtLeastOnce,
            true,
            attributes_json.to_string(),
        )
        .await;
    let _ = client
        .publish(
            format!("{base}/owner/attributes"),
            QoS::AtLeastOnce,
            true,
            attributes_json.to_string(),
        )
        .await;
    let _ = client
        .publish(
            format!("{base}/update/attributes"),
            QoS::AtLeastOnce,
            true,
            attributes_json.to_string(),
        )
        .await;

    // Home Assistant MQTT Update entity state
    let update_state_json = json!({
        "installed_version": "1.29",
        "latest_version": "1.29",
        "title": "GamaKay TK75 HE V2 Firmware (V506)",
        "release_url": "https://gamakay.com/pages/software-gamakay-mechanical-keyboard",
        "release_summary": "Official V1.29 (V506) firmware from GamaKay with improved Hall-Effect ADC sampling, Snap Tap SOCD, and CapsLock LED fix.",
        "in_progress": false,
        "update_percentage": null
    });
    let _ = client
        .publish(
            format!("{base}/update/state"),
            QoS::AtLeastOnce,
            true,
            update_state_json.to_string(),
        )
        .await;
}
