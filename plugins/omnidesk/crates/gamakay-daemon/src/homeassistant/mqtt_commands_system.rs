use std::time::Duration;

use gamakay_protocol::Rgb;
use rumqttc::{AsyncClient, QoS};
use serde_json::json;
use tracing::info;

use crate::config::LightingOwnerMode;

use super::ApiContext;
use super::mqtt_state::publish_full_mqtt_state;
use super::mqtt_telemetry::{
    publish_pc_and_ambilight_telemetry, publish_windows_update_state,
};

pub(super) async fn handle_pc_and_ambilight_mqtt(
    ctx: &ApiContext,
    client: &AsyncClient,
    base: &str,
    suffix: &str,
    payload: &str,
) {
    match suffix {
        // ---------------------------------------------------------------------
        // Windows Host Controls
        // ---------------------------------------------------------------------
        "/pc/sleep/set" => {
            crate::windows_pc::sleep_system();
        }
        "/pc/restart/set" => {
            crate::windows_pc::restart_system();
        }
        "/pc/shutdown/set" => {
            crate::windows_pc::shutdown_system();
        }
        "/pc/lock/set" => {
            crate::windows_pc::lock_workstation();
        }
        "/pc/screen/set" => {
            let power_on = payload.trim().eq_ignore_ascii_case("ON");
            crate::windows_pc::set_monitor_power(power_on);
            let _ = client
                .publish(
                    format!("{base}/pc/screen/state"),
                    QoS::AtLeastOnce,
                    true,
                    if power_on { "ON" } else { "OFF" },
                )
                .await;
        }
        "/pc/update/set" => {
            info!("Received Windows Update installation trigger from Home Assistant!");
            let client = client.clone();
            let base = base.to_owned();
            tokio::spawn(async move {
                let current_build = crate::windows_pc::get_windows_version_string();
                let in_prog = json!({
                    "installed_version": current_build,
                    "latest_version": "Installing updates...",
                    "title": "Windows 11 Updates",
                    "release_url": "https://support.microsoft.com/en-us/windows",
                    "release_summary": "### ⏳ Installation läuft...\n\nWindows Updates werden im Hintergrund heruntergeladen und installiert.",
                    "in_progress": true,
                    "update_percentage": null,
                });
                let _ = client
                    .publish(
                        format!("{base}/pc/update/state"),
                        QoS::AtLeastOnce,
                        true,
                        in_prog.to_string(),
                    )
                    .await;

                crate::windows_pc::trigger_windows_update_install();

                // Wait 15s for background update processes to execute/progress
                tokio::time::sleep(tokio::time::Duration::from_secs(15)).await;

                publish_windows_update_state(&client, &base).await;
            });
        }
        "/pc/omnidesk_update/set" | "/pc/omnidesk_update/install" => {
            info!("Received OmniDesk self-update trigger from Home Assistant!");
            let client = client.clone();
            let base = base.to_owned();
            tokio::spawn(async move {
                let status = crate::windows_pc::check_omnidesk_updates("beta");
                if let Some(url) = status.setup_download_url {
                    let in_prog = json!({
                        "installed_version": status.installed_version,
                        "latest_version": status.latest_version,
                        "title": "OmniDesk Suite",
                        "release_url": status.release_url,
                        "release_summary": "Downloading and applying OmniDesk update in background...",
                        "in_progress": true,
                    });
                    let _ = client
                        .publish(
                            format!("{base}/pc/omnidesk_update/state"),
                            QoS::AtLeastOnce,
                            true,
                            in_prog.to_string(),
                        )
                        .await;
                    crate::windows_pc::trigger_omnidesk_self_update(&url);
                }
            });
        }
        "/pc/media/set" => match payload.trim().to_ascii_uppercase().as_str() {
            "PLAY" | "PAUSE" | "PLAY_PAUSE" => crate::windows_pc::media_play_pause(),
            "NEXT" => crate::windows_pc::media_next_track(),
            "PREVIOUS" | "PREV" => crate::windows_pc::media_prev_track(),
            "STOP" => crate::windows_pc::media_stop(),
            "VOLUME_UP" => crate::windows_pc::media_volume_up(),
            "VOLUME_DOWN" => crate::windows_pc::media_volume_down(),
            "MUTE" => crate::windows_pc::media_volume_mute(),
            _ => crate::windows_pc::media_play_pause(),
        },
        // ---------------------------------------------------------------------
        // Native Ambilight Controls
        // ---------------------------------------------------------------------
        "/ambilight/light/set" => {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                if let Ok(mut s) = ctx.ambilight_state.write() {
                    if let Some(st) = v.get("state").and_then(|x| x.as_str()) {
                        s.power = st.eq_ignore_ascii_case("ON");
                    }
                    if let Some(bri) = v.get("brightness").and_then(|x| x.as_u64()) {
                        s.brightness = ((bri * 100) / 255) as u8;
                    }
                    if let (Some(r), Some(g), Some(b)) = (
                        v.pointer("/color/r").and_then(|x| x.as_u64()),
                        v.pointer("/color/g").and_then(|x| x.as_u64()),
                        v.pointer("/color/b").and_then(|x| x.as_u64()),
                    ) {
                        s.moodlight_color = Rgb::new(r as u8, g as u8, b as u8);
                        s.mode = crate::ambilight::AmbilightMode::Moodlight;
                    }
                    if let Some(eff) = v.get("effect").and_then(|x| x.as_str()) {
                        s.mode = crate::ambilight::AmbilightMode::from_str(eff);
                        if eff == "screen_ambilight"
                            && let Ok(mut g) = ctx.state.write()
                        {
                            g.requested_mode = LightingOwnerMode::ScreenAmbilight;
                        }
                    }
                }
                publish_pc_and_ambilight_telemetry(ctx, client, base).await;
                publish_full_mqtt_state(ctx, client, base).await;
            }
        }
        "/ambilight/mirror/set" => {
            let on = payload.trim().eq_ignore_ascii_case("ON");
            if let Ok(mut s) = ctx.ambilight_state.write() {
                s.mode = if on {
                    crate::ambilight::AmbilightMode::ScreenMirror
                } else {
                    crate::ambilight::AmbilightMode::Moodlight
                };
            }
            if on && let Ok(mut g) = ctx.state.write() {
                g.requested_mode = LightingOwnerMode::ScreenAmbilight;
            }
            publish_pc_and_ambilight_telemetry(ctx, client, base).await;
            publish_full_mqtt_state(ctx, client, base).await;
        }
        "/ambilight/desk_glow/set" => {
            let on = payload.trim().eq_ignore_ascii_case("ON");
            if let Ok(mut s) = ctx.ambilight_state.write() {
                s.desk_glow = on;
            }
            if on
                && let Ok(mut g) = ctx.state.write()
                && g.requested_mode == LightingOwnerMode::Hardware
            {
                g.requested_mode = LightingOwnerMode::ScreenAmbilight;
            }
            publish_pc_and_ambilight_telemetry(ctx, client, base).await;
            publish_full_mqtt_state(ctx, client, base).await;
        }
        "/ambilight/gamma/set" => {
            if let Ok(val) = payload.trim().parse::<f32>() {
                if let Ok(mut s) = ctx.ambilight_state.write() {
                    s.gamma = val.clamp(0.1, 10.0);
                }
                publish_pc_and_ambilight_telemetry(ctx, client, base).await;
            }
        }
        "/ambilight/smoothness/set" => {
            if let Ok(val) = payload.trim().parse::<u8>() {
                if let Ok(mut s) = ctx.ambilight_state.write() {
                    s.smoothness = val;
                }
                publish_pc_and_ambilight_telemetry(ctx, client, base).await;
            }
        }
        "/ambilight/identify/set" => {
            if let Ok(mut s) = ctx.ambilight_state.write() {
                s.trigger_identify(Duration::from_secs(3));
            }
        }
        "/ambilight/standby/set" => {
            let mode = match payload.trim().to_ascii_lowercase().as_str() {
                "warm_ambient" | "breathing" | "rainbow" => payload.trim().to_ascii_lowercase(),
                _ => String::from("off"),
            };
            if let Ok(mut s) = ctx.ambilight_state.write() {
                s.standby_mode = mode;
                s.pending_standby_sync = true;
            }
            publish_pc_and_ambilight_telemetry(ctx, client, base).await;
        }
        "/ambilight/notify/set" => {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                let r = v.get("r").and_then(|x| x.as_u64()).unwrap_or(0) as u8;
                let g = v.get("g").and_then(|x| x.as_u64()).unwrap_or(180) as u8;
                let b = v.get("b").and_then(|x| x.as_u64()).unwrap_or(255) as u8;
                let dur = v
                    .get("duration_ms")
                    .and_then(|x| x.as_u64())
                    .unwrap_or(2000)
                    .clamp(200, 15_000);
                let top_only = v.get("top_only").and_then(|x| x.as_bool()).unwrap_or(true);
                if let Ok(mut s) = ctx.ambilight_state.write() {
                    s.trigger_notify(Rgb::new(r, g, b), Duration::from_millis(dur), top_only);
                }
            }
        }
        "/pc/case_light/set" => {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                let on = v
                    .get("state")
                    .and_then(|x| x.as_str())
                    .map(|s| s.eq_ignore_ascii_case("ON"))
                    .unwrap_or(true);
                let eff = v.get("effect").and_then(|x| x.as_str());
                let has_color = v.pointer("/color/r").is_some();

                let (is_case_sync, r, g, b) = {
                    let mut s = ctx.ambilight_state.write().expect("ambilight lock");
                    s.case_power = on;
                    if let Some(e) = eff {
                        s.case_sync = e == "screen_ambilight";
                    } else if has_color {
                        // Manual color selected, switch away from auto ambilight sync
                        s.case_sync = false;
                    }
                    let r = v
                        .pointer("/color/r")
                        .and_then(|x| x.as_u64())
                        .map(|x| x as u8)
                        .unwrap_or(s.case_color.r);
                    let g = v
                        .pointer("/color/g")
                        .and_then(|x| x.as_u64())
                        .map(|x| x as u8)
                        .unwrap_or(s.case_color.g);
                    let b = v
                        .pointer("/color/b")
                        .and_then(|x| x.as_u64())
                        .map(|x| x as u8)
                        .unwrap_or(s.case_color.b);
                    if has_color {
                        s.case_color = Rgb::new(r, g, b);
                    }
                    (s.case_sync, r, g, b)
                };

                if !is_case_sync || !on {
                    crate::windows_pc::set_case_lighting(r, g, b, on);
                }
                let state_json = json!({
                    "state": if on { "ON" } else { "OFF" },
                    "color_mode": "rgb",
                    "brightness": 255,
                    "color": { "r": r, "g": g, "b": b },
                    "effect": if is_case_sync { "screen_ambilight" } else { "static" },
                });
                let _ = client
                    .publish(
                        format!("{base}/pc/case_light/state"),
                        QoS::AtLeastOnce,
                        true,
                        state_json.to_string(),
                    )
                    .await;
            }
        }
        _ => {}
    }
}
