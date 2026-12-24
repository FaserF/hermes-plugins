use anyhow::Result;
use rumqttc::{AsyncClient, QoS};
use serde_json::json;

use super::ApiContext;
use super::mqtt_discovery_keyboard::keyboard_discovery_configs;
use super::mqtt_discovery_system::system_discovery_configs;

pub(super) async fn publish_ha_discovery(
    client: &AsyncClient,
    disc: &str,
    base: &str,
    ctx: &ApiContext,
) -> Result<()> {
    let avail = format!("{base}/availability");
    let periph_avail = format!("{base}/peripherals/availability");
    let (dev_id_str, dev_name, dev_model, fw_version_display) = {
        let g = ctx.state.read().expect("state lock");
        match g.last_identity {
            Some(ref id) => {
                let model = gamakay_protocol::DeviceRegistry::resolve(id.vid, id.pid, id.dev_id);
                let caps = model.capabilities();
                let rel = if id.usb_version == 0x0506 {
                    "1.29"
                } else if id.usb_version == 0x0503 {
                    "1.26"
                } else {
                    "1.29"
                };
                (
                    format!("gamakay_{:04x}_{:04x}", id.vid, id.pid),
                    caps.display_name.to_string(),
                    format!("{} ({})", caps.display_name, caps.mcu_family),
                    format!("{rel} (0x{:04X})", id.usb_version),
                )
            }
            None => (
                String::from("gamakay_3151_5030"),
                String::from("GamaKay TK75 HE V2 ISO"),
                String::from("TK75 HE V2 (RY5088)"),
                String::from("1.29 (0x0506)"),
            ),
        }
    };

    let (cfg_pc, cfg_ambi, pc_config_url) = {
        let c = ctx.cfg.read().expect("cfg lock");
        let url = c
            .mqtt
            .configuration_url
            .clone()
            .unwrap_or_else(|| format!("http://{}/", c.http_bind));
        (c.windows_pc.clone(), c.ambilight.clone(), url)
    };

    let via_device_pc: Option<String> = if cfg_pc.enabled && cfg_pc.link_peripherals {
        Some(cfg_pc.device_id.clone())
    } else {
        None
    };

    let mut pc_dev_map = serde_json::Map::new();
    pc_dev_map.insert("identifiers".to_string(), json!([&cfg_pc.device_id]));
    if let Some(mac) = crate::windows_pc::detect_primary_mac_address() {
        pc_dev_map.insert("connections".to_string(), json!([["mac", mac]]));
    }
    pc_dev_map.insert("name".to_string(), json!(&cfg_pc.name));
    pc_dev_map.insert("manufacturer".to_string(), json!(&cfg_pc.manufacturer));
    pc_dev_map.insert("model".to_string(), json!(&cfg_pc.model));
    pc_dev_map.insert(
        "sw_version".to_string(),
        json!(crate::windows_pc::get_windows_version_string()),
    );
    pc_dev_map.insert("configuration_url".to_string(), json!(&pc_config_url));
    let pc_dev = json!(pc_dev_map);

    let mut dev_map = serde_json::Map::new();
    dev_map.insert("identifiers".to_string(), json!([dev_id_str]));
    dev_map.insert("name".to_string(), json!(dev_name));
    dev_map.insert("manufacturer".to_string(), json!("GamaKay"));
    dev_map.insert("model".to_string(), json!(dev_model));
    dev_map.insert("sw_version".to_string(), json!(fw_version_display));
    if let Some(ref via) = via_device_pc {
        dev_map.insert("via_device".to_string(), json!(via));
    }
    dev_map.insert("configuration_url".to_string(), json!(&pc_config_url));
    let dev = json!(dev_map);

    let ambi_id = format!(
        "ambilight_{}",
        cfg_ambi
            .serial_port
            .to_lowercase()
            .replace([':', '/', '\\', ' '], "_")
    );
    let ambi_model = format!(
        "WS2812B {}-LED Strip ({})",
        cfg_ambi.led_count, cfg_ambi.serial_port
    );
    let mut ambi_map = serde_json::Map::new();
    ambi_map.insert("identifiers".to_string(), json!([ambi_id]));
    ambi_map.insert("name".to_string(), json!(&cfg_ambi.name));
    ambi_map.insert("manufacturer".to_string(), json!(&cfg_ambi.manufacturer));
    ambi_map.insert("model".to_string(), json!(ambi_model));
    ambi_map.insert("sw_version".to_string(), json!("1.4.0"));
    if let Some(ref via) = via_device_pc {
        ambi_map.insert("via_device".to_string(), json!(via));
    }
    ambi_map.insert("configuration_url".to_string(), json!(&pc_config_url));
    let ambi_dev = json!(ambi_map);

    let mut akko_map = serde_json::Map::new();
    akko_map.insert("identifiers".to_string(), json!(["akko_5075b_plus"]));
    akko_map.insert("name".to_string(), json!("Akko 5075B Plus (ISO-DE)"));
    akko_map.insert("manufacturer".to_string(), json!("Akko"));
    akko_map.insert("model".to_string(), json!("5075B Plus Tri-Mode (ISO-DE)"));
    akko_map.insert("sw_version".to_string(), json!("1.0.3"));
    if let Some(ref via) = via_device_pc {
        akko_map.insert("via_device".to_string(), json!(via));
    }
    akko_map.insert("configuration_url".to_string(), json!(&pc_config_url));
    let akko_dev = json!(akko_map);

    let mut rapid_map = serde_json::Map::new();
    rapid_map.insert("identifiers".to_string(), json!(["cm_storm_rapid_i"]));
    rapid_map.insert("name".to_string(), json!("CM Storm QuickFire Rapid-i"));
    rapid_map.insert("manufacturer".to_string(), json!("Cooler Master"));
    rapid_map.insert("model".to_string(), json!("QuickFire Rapid-i (ISO-DE)"));
    rapid_map.insert("sw_version".to_string(), json!("1.22"));
    if let Some(ref via) = via_device_pc {
        rapid_map.insert("via_device".to_string(), json!(via));
    }
    rapid_map.insert("configuration_url".to_string(), json!(&pc_config_url));
    let rapid_dev = json!(rapid_map);

    let mut configs = keyboard_discovery_configs(
        disc,
        base,
        &avail,
        &periph_avail,
        &dev,
        &akko_dev,
        &rapid_dev,
    );
    configs.extend(system_discovery_configs(
        disc,
        base,
        &avail,
        &periph_avail,
        &ambi_dev,
        &pc_dev,
    ));

    for (topic, body) in configs {
        client
            .publish(topic, QoS::AtLeastOnce, true, serde_json::to_vec(&body)?)
            .await?;
    }

    // Unregister legacy redundant install_update button from HA registry
    let _ = client
        .publish(
            format!("{disc}/button/gamakay_tk75hev2/install_update/config"),
            QoS::AtLeastOnce,
            true,
            "",
        )
        .await;

    // Unregister legacy redundant sensor.gamakay_tk75_he_v2_iso_usb_firmware and switch.rainbow_mode from HA registry
    let _ = client
        .publish(
            format!("{disc}/switch/gamakay_tk75hev2/rainbow_mode/config"),
            QoS::AtLeastOnce,
            true,
            "",
        )
        .await;
    let _ = client
        .publish(
            format!("{base}/rainbow_mode/state"),
            QoS::AtLeastOnce,
            true,
            "",
        )
        .await;
    let _ = client
        .publish(
            format!("{disc}/sensor/gamakay_tk75hev2/usb_firmware/config"),
            QoS::AtLeastOnce,
            true,
            "",
        )
        .await;
    let _ = client
        .publish(
            format!("{base}/usb_firmware/state"),
            QoS::AtLeastOnce,
            true,
            "",
        )
        .await;

    // Publish device_automation button triggers for KC_HA_01 .. KC_HA_08
    for id in 1..=8u8 {
        let trig_topic = format!("{disc}/device_automation/gamakay_tk75hev2/kc_ha_{id:02}/config");
        let trig_body = json!({
            "automation_type": "trigger",
            "type": "button_short_press",
            "subtype": format!("kc_ha_{id:02}"),
            "topic": format!("{base}/trigger/kc_ha_{id:02}"),
            "payload": "press",
            "device": dev,
        });
        client
            .publish(
                trig_topic,
                QoS::AtLeastOnce,
                true,
                serde_json::to_vec(&trig_body)?,
            )
            .await?;
    }

    Ok(())
}
