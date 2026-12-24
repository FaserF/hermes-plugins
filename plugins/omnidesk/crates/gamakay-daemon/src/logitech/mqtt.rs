//! Home Assistant MQTT discovery, command dispatch, and state publishing for Logitech HID++ mice.

use super::*;

#[allow(clippy::too_many_arguments)]
pub(super) async fn publish_logitech_discovery(
    client: &rumqttc::AsyncClient,
    disc: &str,
    base: &str,
    avail: &str,
    periph_avail: &str,
    mouse_id: &str,
    mouse_dev: &serde_json::Value,
    fw_ver: &str,
    fw_title: &str,
) {
    // Clear any legacy redundant duplicate topics from HA registry
    let old_duplicate_topics = [
        format!("{disc}/sensor/logitech_logitech_mx_master_3/battery/config"),
        format!("{disc}/number/logitech_logitech_mx_master_3/dpi/config"),
        format!("{disc}/number/logitech_logitech_mx_master_3/sensitivity/config"),
        format!("{disc}/select/logitech_logitech_mx_master_3/smartshift_mode/config"),
        format!("{disc}/switch/logitech_logitech_mx_master_3/smartshift/config"),
        format!("{disc}/update/logitech_logitech_mx_master_3/firmware/config"),
        format!("{disc}/light/logitech_logitech_mx_master_3/led/config"),
    ];
    for old_t in old_duplicate_topics {
        let _ = client
            .publish(old_t, rumqttc::QoS::AtLeastOnce, true, "")
            .await;
    }

    let configs = [
        (
            format!("{disc}/sensor/{mouse_id}/battery/config"),
            serde_json::json!({
                "name": "Battery",
                "unique_id": format!("{mouse_id}_battery"),
                "device_class": "battery",
                "unit_of_measurement": "%",
                "state_topic": format!("{base}/battery/state"),
                "availability_topic": avail,
                "device": mouse_dev,
            }),
        ),
        (
            format!("{disc}/number/{mouse_id}/dpi/config"),
            serde_json::json!({
                "name": "Sensor DPI",
                "unique_id": format!("{mouse_id}_dpi"),
                "icon": "mdi:cursor-default-click-outline",
                "min": 200,
                "max": 4000,
                "step": 50,
                "mode": "slider",
                "state_topic": format!("{base}/dpi/state"),
                "command_topic": format!("{base}/dpi/set"),
                "availability_topic": avail,
                "device": mouse_dev,
            }),
        ),
        (
            format!("{disc}/switch/{mouse_id}/smartshift/config"),
            serde_json::json!({
                "name": "SmartShift (Ratchet Mode)",
                "unique_id": format!("{mouse_id}_smartshift"),
                "icon": "mdi:cog-clockwise",
                "state_topic": format!("{base}/smartshift/state"),
                "command_topic": format!("{base}/smartshift/set"),
                "payload_on": "ON",
                "payload_off": "OFF",
                "availability_topic": periph_avail,
                "device": mouse_dev,
            }),
        ),
        (
            format!("{disc}/select/{mouse_id}/smartshift_mode/config"),
            serde_json::json!({
                "name": "Scroll Wheel Mode",
                "unique_id": format!("{mouse_id}_smartshift_mode"),
                "icon": "mdi:mouse-move-vertical",
                "options": ["Ratchet", "Free"],
                "state_topic": format!("{base}/smartshift_mode/state"),
                "command_topic": format!("{base}/smartshift_mode/set"),
                "availability_topic": avail,
                "device": mouse_dev,
            }),
        ),
        (
            format!("{disc}/number/{mouse_id}/sensitivity/config"),
            serde_json::json!({
                "name": "SmartShift Sensitivity",
                "unique_id": format!("{mouse_id}_sensitivity"),
                "icon": "mdi:speedometer-slow",
                "min": 1,
                "max": 50,
                "step": 1,
                "mode": "slider",
                "state_topic": format!("{base}/sensitivity/state"),
                "command_topic": format!("{base}/sensitivity/set"),
                "availability_topic": avail,
                "device": mouse_dev,
            }),
        ),
        (
            format!("{disc}/update/{mouse_id}/firmware/config"),
            serde_json::json!({
                "name": "Firmware",
                "unique_id": format!("{mouse_id}_firmware"),
                "state_topic": format!("{base}/update/state"),
                "availability_topic": avail,
                "device": mouse_dev,
                "entity_category": "diagnostic",
                "device_class": "firmware",
            }),
        ),
        (
            format!("{disc}/light/{mouse_id}/led/config"),
            serde_json::json!({
                "name": "Status LED",
                "unique_id": format!("{mouse_id}_led"),
                "icon": "mdi:led-on",
                "schema": "json",
                "brightness": true,
                "state_topic": format!("{base}/led/state"),
                "command_topic": format!("{base}/led/set"),
                "availability_topic": periph_avail,
                "device": mouse_dev,
            }),
        ),
    ];

    for (topic, body) in configs {
        let _ = client
            .publish(
                topic,
                rumqttc::QoS::AtLeastOnce,
                true,
                serde_json::to_vec(&body).unwrap_or_default(),
            )
            .await;
    }

    // Publish initial firmware update state
    let update_json = serde_json::json!({
        "installed_version": fw_ver,
        "latest_version": fw_ver,
        "title": fw_title,
        "release_url": "https://support.logi.com/hc/en-us/articles/360035037273",
        "release_summary": "Official Logitech MX Master 3 firmware release.",
        "in_progress": false,
        "update_percentage": null
    });
    let _ = client
        .publish(
            format!("{base}/update/state"),
            rumqttc::QoS::AtLeastOnce,
            true,
            update_json.to_string(),
        )
        .await;

    // Publish initial LED state
    let led_json = serde_json::json!({
        "state": "ON",
        "brightness": 255
    });
    let _ = client
        .publish(
            format!("{base}/led/state"),
            rumqttc::QoS::AtLeastOnce,
            true,
            led_json.to_string(),
        )
        .await;

    for suffix in [
        "dpi/set",
        "smartshift/set",
        "smartshift_mode/set",
        "sensitivity/set",
        "led/set",
    ] {
        let _ = client
            .subscribe(format!("{base}/{suffix}"), rumqttc::QoS::AtLeastOnce)
            .await;
    }
}

pub(super) async fn handle_logitech_mqtt_command(
    ctrl: &LogitechController,
    client: &rumqttc::AsyncClient,
    base: &str,
    topic: &str,
    payload: String,
) {
    if topic.ends_with("/dpi/set") {
        if let Ok(val) = payload.parse::<u16>() {
            let _ = ctrl.set_dpi(val).await;
            let _ = client
                .publish(
                    format!("{base}/dpi/state"),
                    rumqttc::QoS::AtLeastOnce,
                    true,
                    val.to_string(),
                )
                .await;
        }
    } else if topic.ends_with("/smartshift/set") {
        let mode = if payload == "ON" { "Ratchet" } else { "Free" };
        let _ = ctrl.set_smartshift_mode(mode).await;
        let _ = client
            .publish(
                format!("{base}/smartshift/state"),
                rumqttc::QoS::AtLeastOnce,
                true,
                payload,
            )
            .await;
        let _ = client
            .publish(
                format!("{base}/smartshift_mode/state"),
                rumqttc::QoS::AtLeastOnce,
                true,
                mode,
            )
            .await;
    } else if topic.ends_with("/smartshift_mode/set") {
        let _ = ctrl.set_smartshift_mode(&payload).await;
        let _ = client
            .publish(
                format!("{base}/smartshift_mode/state"),
                rumqttc::QoS::AtLeastOnce,
                true,
                payload.clone(),
            )
            .await;
        let _ = client
            .publish(
                format!("{base}/smartshift/state"),
                rumqttc::QoS::AtLeastOnce,
                true,
                if payload == "Ratchet" { "ON" } else { "OFF" },
            )
            .await;
    } else if topic.ends_with("/sensitivity/set") {
        if let Ok(val) = payload.parse::<u8>() {
            let _ = ctrl.set_smartshift_sensitivity(val).await;
            let _ = client
                .publish(
                    format!("{base}/sensitivity/state"),
                    rumqttc::QoS::AtLeastOnce,
                    true,
                    val.to_string(),
                )
                .await;
        }
    } else if topic.ends_with("/led/set") {
        let mut on = true;
        let mut bri = 255u8;
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&payload) {
            if let Some(s) = val.get("state").and_then(|x| x.as_str()) {
                on = s == "ON";
            }
            if let Some(b) = val.get("brightness").and_then(|x| x.as_u64()) {
                bri = b.min(255) as u8;
            }
        } else {
            on = payload == "ON" || payload == "true";
        }
        let _ = ctrl.set_led(Some(on), Some(bri), None).await;
        let echo = serde_json::json!({
            "state": if on { "ON" } else { "OFF" },
            "brightness": bri
        });
        let _ = client
            .publish(
                format!("{base}/led/state"),
                rumqttc::QoS::AtLeastOnce,
                true,
                echo.to_string(),
            )
            .await;
    }
}

pub(super) async fn publish_logitech_state(
    client: &rumqttc::AsyncClient,
    base: &str,
    st: LogitechMouseStatus,
) {
    let _ = client
        .publish(
            format!("{base}/battery/state"),
            rumqttc::QoS::AtLeastOnce,
            true,
            st.battery_pct.to_string(),
        )
        .await;
    if let Some(dpi) = st.current_dpi {
        let _ = client
            .publish(
                format!("{base}/dpi/state"),
                rumqttc::QoS::AtLeastOnce,
                true,
                dpi.to_string(),
            )
            .await;
    }
    let _ = client
        .publish(
            format!("{base}/smartshift/state"),
            rumqttc::QoS::AtLeastOnce,
            true,
            if st.smartshift_active { "ON" } else { "OFF" },
        )
        .await;
    let _ = client
        .publish(
            format!("{base}/smartshift_mode/state"),
            rumqttc::QoS::AtLeastOnce,
            true,
            st.smartshift_mode,
        )
        .await;
    let _ = client
        .publish(
            format!("{base}/sensitivity/state"),
            rumqttc::QoS::AtLeastOnce,
            true,
            st.smartshift_sensitivity.to_string(),
        )
        .await;
    let led_json = serde_json::json!({
        "state": if st.led_on { "ON" } else { "OFF" },
        "brightness": st.led_brightness
    });
    let _ = client
        .publish(
            format!("{base}/led/state"),
            rumqttc::QoS::AtLeastOnce,
            true,
            led_json.to_string(),
        )
        .await;
}
