use gamakay_protocol::Rgb;
use rumqttc::{AsyncClient, QoS};
use serde_json::json;

use super::ApiContext;

pub(super) async fn publish_pc_and_ambilight_telemetry(ctx: &ApiContext, client: &AsyncClient, base: &str) {
    let metrics = crate::windows_pc::gather_host_metrics();
    let mut pc_pairs = vec![
        (
            format!("{base}/pc/cpu/state"),
            format!("{:.1}", metrics.cpu_usage_pct),
        ),
        (
            format!("{base}/pc/ram/state"),
            format!("{:.1}", metrics.ram_usage_pct),
        ),
        (
            format!("{base}/pc/ram_free/state"),
            format!("{:.1}", metrics.ram_free_gb),
        ),
        (
            format!("{base}/pc/disk_free/state"),
            format!("{:.1}", metrics.disk_free_gb),
        ),
        (
            format!("{base}/pc/active_window/state"),
            metrics.active_window.clone(),
        ),
        (format!("{base}/pc/screen/state"), String::from("ON")),
    ];

    let mut cpu_attributes = json!({
        "cpu_usage_pct": metrics.cpu_usage_pct,
        "ram_usage_pct": metrics.ram_usage_pct,
        "ram_total_gb": metrics.ram_total_gb,
        "ram_free_gb": metrics.ram_free_gb,
        "disk_free_gb": metrics.disk_free_gb,
        "active_window": metrics.active_window,
        "windows_build": metrics.windows_build,
    });

    if let (Some(temp), Some(power), Some(fan), Some(mem)) = (
        metrics.gpu_temp_c,
        metrics.gpu_power_w,
        metrics.gpu_fan_pct,
        metrics.gpu_mem_used_mb,
    ) {
        pc_pairs.push((format!("{base}/pc/gpu/state"), format!("{:.1}", temp)));
        let gpu_attrs = json!({
            "gpu_name": "NVIDIA GeForce RTX 3060 12GB",
            "temperature_c": temp,
            "power_draw_w": power,
            "fan_speed_pct": fan,
            "memory_used_mb": mem,
        });
        if let Some(map) = cpu_attributes.as_object_mut() {
            map.insert("gpu_temperature_c".to_string(), json!(temp));
            map.insert("gpu_power_w".to_string(), json!(power));
            map.insert("gpu_fan_speed_pct".to_string(), json!(fan));
            map.insert("gpu_memory_used_mb".to_string(), json!(mem));
        }
        let _ = client
            .publish(
                format!("{base}/pc/gpu/attributes"),
                QoS::AtMostOnce,
                true,
                gpu_attrs.to_string(),
            )
            .await;
    }

    let _ = client
        .publish(
            format!("{base}/pc/cpu/attributes"),
            QoS::AtMostOnce,
            true,
            cpu_attributes.to_string(),
        )
        .await;

    for (topic, val) in pc_pairs {
        let _ = client.publish(topic, QoS::AtMostOnce, true, val).await;
    }

    let media_json = json!({
        "state": "playing",
        "media_title": metrics.active_window,
    });
    let _ = client
        .publish(
            format!("{base}/pc/media/state"),
            QoS::AtMostOnce,
            true,
            media_json.to_string(),
        )
        .await;

    let ambi_snap = {
        if let Ok(s) = ctx.ambilight_state.read() {
            Some((
                s.power,
                s.brightness,
                s.moodlight_color,
                s.mode,
                s.desk_glow,
                s.gamma,
                s.smoothness,
                s.standby_mode.clone(),
            ))
        } else {
            None
        }
    };

    if let Some((pwr, bri, color, mode, desk_glow, gamma, smoothness, standby_mode)) = ambi_snap {
        let ambi_light_json = json!({
            "state": if pwr { "ON" } else { "OFF" },
            "color_mode": "rgb",
            "brightness": ((bri as u16 * 255) / 100) as u8,
            "color": {
                "r": color.r,
                "g": color.g,
                "b": color.b,
            },
            "effect": mode.as_str(),
        });
        let _ = client
            .publish(
                format!("{base}/ambilight/light/state"),
                QoS::AtMostOnce,
                true,
                ambi_light_json.to_string(),
            )
            .await;
        let _ = client
            .publish(
                format!("{base}/ambilight/mirror/state"),
                QoS::AtMostOnce,
                true,
                if mode == crate::ambilight::AmbilightMode::ScreenMirror {
                    "ON"
                } else {
                    "OFF"
                },
            )
            .await;
        let _ = client
            .publish(
                format!("{base}/ambilight/desk_glow/state"),
                QoS::AtMostOnce,
                true,
                if desk_glow { "ON" } else { "OFF" },
            )
            .await;
        let _ = client
            .publish(
                format!("{base}/ambilight/gamma/state"),
                QoS::AtMostOnce,
                true,
                format!("{:.1}", gamma),
            )
            .await;
        let _ = client
            .publish(
                format!("{base}/ambilight/smoothness/state"),
                QoS::AtMostOnce,
                true,
                smoothness.to_string(),
            )
            .await;
        let _ = client
            .publish(
                format!("{base}/ambilight/standby/state"),
                QoS::AtMostOnce,
                true,
                standby_mode,
            )
            .await;
    }

    let (case_power, is_case_sync, case_color) = ctx
        .ambilight_state
        .read()
        .map(|s| (s.case_power, s.case_sync, s.case_color))
        .unwrap_or((true, true, Rgb::new(0, 180, 255)));
    let case_light_json = json!({
        "state": if case_power { "ON" } else { "OFF" },
        "color_mode": "rgb",
        "brightness": 255,
        "color": {
            "r": case_color.r,
            "g": case_color.g,
            "b": case_color.b,
        },
        "effect": if is_case_sync { "screen_ambilight" } else { "static" },
    });
    let _ = client
        .publish(
            format!("{base}/pc/case_light/state"),
            QoS::AtMostOnce,
            true,
            case_light_json.to_string(),
        )
        .await;
}

pub(super) async fn publish_windows_update_state(client: &AsyncClient, base: &str) {
    let update_status = crate::windows_pc::check_windows_updates();
    let body = json!({
        "installed_version": update_status.current_build,
        "latest_version": update_status.latest_title,
        "title": "Windows 11 Updates",
        "release_url": update_status.primary_url,
        "release_summary": update_status.markdown_changelog,
        "in_progress": false,
        "update_percentage": null,
    });
    let _ = client
        .publish(
            format!("{base}/pc/update/state"),
            QoS::AtLeastOnce,
            true,
            body.to_string(),
        )
        .await;
}

pub(super) async fn publish_omnidesk_update_state(client: &AsyncClient, base: &str) {
    let status = crate::windows_pc::check_omnidesk_updates("beta");
    let body = json!({
        "installed_version": status.installed_version,
        "latest_version": status.latest_version,
        "title": "OmniDesk Suite",
        "release_url": status.release_url,
        "release_summary": status.release_summary,
        "in_progress": false,
        "update_percentage": null,
    });
    let _ = client
        .publish(
            format!("{base}/pc/omnidesk_update/state"),
            QoS::AtLeastOnce,
            true,
            body.to_string(),
        )
        .await;
}
