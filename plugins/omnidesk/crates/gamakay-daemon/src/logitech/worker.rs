//! Background MQTT & polling worker for connected Logitech HID++ mice.

use super::*;
use super::mqtt::{handle_logitech_mqtt_command, publish_logitech_discovery, publish_logitech_state};

/// Background worker that queries connected Logitech mouse telemetry every 30s
/// and exposes it directly to Home Assistant MQTT and the local REST API.
pub fn spawn_logitech_worker(
    mqtt_cfg: crate::config::MqttConfig,
    via_device: Option<String>,
    configuration_url: Option<String>,
    shared_ctrl: SharedLogitechController,
) {
    tokio::spawn(async move {
        let route = match LogitechController::discover_best_route().await {
            Some(r) => r,
            None => DeviceRoute::Direct {
                vendor_id: 0x046d,
                product_id: 0xb023,
            },
        };
        let controller = Arc::new(LogitechController::new_with_route(route.clone()));
        *shared_ctrl.write().await = Some(Arc::clone(&controller));

        if !mqtt_cfg.enabled {
            loop {
                let _ = controller.refresh().await;
                tokio::time::sleep(std::time::Duration::from_secs(30)).await;
            }
        }

        // Query real device firmware entities via HID++ 0x0003
        let mut fw_ver = String::from("19.1.15");
        let mut fw_display = String::from("19.1.15 (MPM 19.01.B0015)");
        let mut fw_title = String::from("Logitech Mouse Firmware (MPM 19.01)");
        if let Ok(ents) = host::dump_firmware_entities(&route).await {
            for ent in &ents {
                if let openlogi_hid::FirmwareEntity::Readable { info, .. } = ent
                    && (info.active || info.prefix == "MPM")
                {
                    fw_ver = format!("{}.{}.{}", info.number, info.revision, info.build);
                    fw_display = format!(
                        "{}.{}.{} ({} {:02}.{:02}_B{:04})",
                        info.number,
                        info.revision,
                        info.build,
                        info.prefix,
                        info.number,
                        info.revision,
                        info.build
                    );
                    fw_title = format!(
                        "Logitech Firmware ({} {:02}.{:02})",
                        info.prefix, info.number, info.revision
                    );
                    break;
                }
            }
        }
        if let Ok(mut st) = controller.status.try_write() {
            st.firmware_version = fw_ver.clone();
        }

        let (mouse_name, mouse_id) = {
            let st = controller.status.read().await;
            let n = st.name.clone();
            let slug = n.to_lowercase().replace([' ', '-', '.'], "_");
            let clean_slug = slug.strip_prefix("logitech_").unwrap_or(&slug);
            (n, format!("logitech_{clean_slug}"))
        };

        let mut opts = rumqttc::MqttOptions::new(
            format!("{}-logitech", mqtt_cfg.client_id),
            &mqtt_cfg.host,
            mqtt_cfg.port,
        );
        opts.set_keep_alive(std::time::Duration::from_secs(30));
        let avail_topic = format!("{}/logitech/availability", mqtt_cfg.base_topic);
        opts.set_last_will(rumqttc::LastWill::new(
            avail_topic.clone(),
            "offline",
            rumqttc::QoS::AtLeastOnce,
            true,
        ));
        if let (Some(u), Some(p)) = (&mqtt_cfg.username, &mqtt_cfg.password) {
            opts.set_credentials(u, p);
        }

        let (client, mut eventloop) = rumqttc::AsyncClient::new(opts, 64);
        let base = format!("{}/logitech", mqtt_cfg.base_topic);
        let disc = mqtt_cfg.discovery_prefix.clone();

        let display_model = format!(
            "{} (HID++)",
            mouse_name.strip_prefix("Logitech ").unwrap_or(&mouse_name)
        );
        let mut mouse_map = serde_json::Map::new();
        mouse_map.insert("identifiers".to_string(), serde_json::json!([&mouse_id]));
        mouse_map.insert("name".to_string(), serde_json::json!(&mouse_name));
        mouse_map.insert("manufacturer".to_string(), serde_json::json!("Logitech"));
        mouse_map.insert("model".to_string(), serde_json::json!(display_model));
        mouse_map.insert("sw_version".to_string(), serde_json::json!(fw_display));
        if let Some(ref via) = via_device {
            mouse_map.insert("via_device".to_string(), serde_json::json!(via));
        }
        let cfg_url = configuration_url.unwrap_or_else(|| "https://support.logi.com".to_string());
        mouse_map.insert("configuration_url".to_string(), serde_json::json!(cfg_url));
        let mouse_dev = serde_json::json!(mouse_map);

        let ctrl_clone = Arc::clone(&controller);
        let client_clone = client.clone();
        let base_clone = base.clone();
        let disc_clone = disc.clone();
        let avail_clone = avail_topic.clone();
        let periph_avail_clone = format!("{}/peripherals/availability", mqtt_cfg.base_topic);
        let fw_ver_clone = fw_ver.clone();
        let fw_title_clone = fw_title.clone();
        let mouse_id_clone = mouse_id.clone();

        tokio::spawn(async move {
            loop {
                match eventloop.poll().await {
                    Ok(rumqttc::Event::Incoming(rumqttc::Incoming::ConnAck(_))) => {
                        info!("Connected Logitech MQTT client to broker; publishing discovery");
                        let _ = client_clone
                            .publish(&avail_clone, rumqttc::QoS::AtLeastOnce, true, "online")
                            .await;
                        let _ = client_clone
                            .publish(
                                &periph_avail_clone,
                                rumqttc::QoS::AtLeastOnce,
                                true,
                                "online",
                            )
                            .await;
                        publish_logitech_discovery(
                            &client_clone,
                            &disc_clone,
                            &base_clone,
                            &avail_clone,
                            &periph_avail_clone,
                            &mouse_id_clone,
                            &mouse_dev,
                            &fw_ver_clone,
                            &fw_title_clone,
                        )
                        .await;
                    }
                    Ok(rumqttc::Event::Incoming(rumqttc::Incoming::Publish(p))) => {
                        let payload = String::from_utf8_lossy(&p.payload).to_string();
                        handle_logitech_mqtt_command(
                            &ctrl_clone,
                            &client_clone,
                            &base_clone,
                            &p.topic,
                            payload,
                        )
                        .await;
                    }
                    Ok(_) => {}
                    Err(_) => {
                        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    }
                }
            }
        });

        // 30s Polling Loop
        loop {
            if let Ok(st) = controller.refresh().await {
                publish_logitech_state(&client, &base, st).await;
            }
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        }
    });
}
