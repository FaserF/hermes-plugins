use gamakay_protocol::{
    HaOverlayEffect, HaZoneOverlay, LightSetting, MainLightEffect, PollingRate, Rgb,
    SideLightEffect, SideLightSetting,
};
use rumqttc::{AsyncClient, QoS};
use serde_json::json;

use crate::config::LightingOwnerMode;
use crate::lighting_bridge::HardwareCommand;

use super::ApiContext;
use super::mqtt_commands_screen::handle_screen_and_firmware_mqtt;
use super::mqtt_commands_system::handle_pc_and_ambilight_mqtt;
use super::mqtt_state::publish_full_mqtt_state;

pub(super) async fn handle_mqtt_command(
    ctx: &ApiContext,
    client: &AsyncClient,
    base: &str,
    topic: &str,
    payload: &str,
) {
    let suffix = topic.strip_prefix(base).unwrap_or("");
    match suffix {
        "/owner/set"
        | "/profile/set"
        | "/polling/set"
        | "/main_rgb/set"
        | "/side_bar/set"
        | "/alert_overlay/set"
        | "/main_speed/set"
        | "/side_speed/set" => {
            handle_keyboard_lighting_mqtt(ctx, client, base, suffix, payload).await;
        }
        "/tft_date_format/set"
        | "/sync_clock/set"
        | "/screen_power/set"
        | "/screen_card_title/set"
        | "/screen/card/set"
        | "/screen/notify"
        | "/screen_message/set"
        | "/update/set"
        | "/update/install"
        | "/install_update/set" => {
            handle_screen_and_firmware_mqtt(ctx, client, base, suffix, payload).await;
        }
        _ => {
            handle_pc_and_ambilight_mqtt(ctx, client, base, suffix, payload).await;
        }
    }
}

async fn handle_keyboard_lighting_mqtt(
    ctx: &ApiContext,
    client: &AsyncClient,
    base: &str,
    suffix: &str,
    payload: &str,
) {
    match suffix {
        "/owner/set" => {
            if let Some(mode) = LightingOwnerMode::from_name(payload) {
                if let Ok(mut g) = ctx.state.write() {
                    g.requested_mode = mode;
                }
                publish_full_mqtt_state(ctx, client, base).await;
            }
        }
        "/profile/set" => {
            if let Some(num_ch) = payload.chars().last()
                && let Some(d) = num_ch.to_digit(10)
                && (1..=4).contains(&d)
            {
                if let Ok(mut g) = ctx.state.write() {
                    g.active_profile = (d - 1) as u8;
                }
                let _ = ctx.cmd_tx.send(HardwareCommand::SetProfile((d - 1) as u8));
                let _ = client
                    .publish(
                        format!("{base}/profile/state"),
                        QoS::AtLeastOnce,
                        true,
                        payload,
                    )
                    .await;
            }
        }
        "/polling/set" => {
            if let Some(hz_str) = payload.split_whitespace().next()
                && let Ok(hz) = hz_str.parse::<u16>()
                && let Some(rate) = PollingRate::from_hz(hz)
            {
                if let Ok(mut g) = ctx.state.write() {
                    g.polling_hz = rate.as_hz();
                }
                let _ = ctx.cmd_tx.send(HardwareCommand::SetPollingRate(rate));
                let _ = client
                    .publish(
                        format!("{base}/polling/state"),
                        QoS::AtLeastOnce,
                        true,
                        payload,
                    )
                    .await;
            }
        }
        "/main_rgb/set" => {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                let state_on = v.get("state").and_then(|s| s.as_str()) != Some("OFF");
                if !state_on {
                    let off_cfg = LightSetting {
                        effect: MainLightEffect::Off,
                        ..LightSetting::default()
                    };
                    if let Ok(mut g) = ctx.state.write() {
                        g.requested_mode = LightingOwnerMode::Hardware;
                        g.main_light = off_cfg;
                    }
                    let _ = ctx.cmd_tx.send(HardwareCommand::ClearRamFrame);
                    let _ = ctx.cmd_tx.send(HardwareCommand::SetMainLight(off_cfg));
                    publish_full_mqtt_state(ctx, client, base).await;
                    return;
                }
                if let Some(eff) = v.get("effect").and_then(|e| e.as_str())
                    && let Some(host_mode) = LightingOwnerMode::from_name(eff)
                    && host_mode != LightingOwnerMode::Hardware
                {
                    if let Ok(mut g) = ctx.state.write() {
                        g.requested_mode = host_mode;
                    }
                    publish_full_mqtt_state(ctx, client, base).await;
                    return;
                }
                let prev = ctx.state.read().expect("state lock").main_light;
                let r = v
                    .pointer("/color/r")
                    .and_then(|x| x.as_u64())
                    .map(|x| x as u8)
                    .unwrap_or(prev.color.r);
                let g_c = v
                    .pointer("/color/g")
                    .and_then(|x| x.as_u64())
                    .map(|x| x as u8)
                    .unwrap_or(prev.color.g);
                let b = v
                    .pointer("/color/b")
                    .and_then(|x| x.as_u64())
                    .map(|x| x as u8)
                    .unwrap_or(prev.color.b);
                let bri_step = v
                    .get("brightness")
                    .and_then(|x| x.as_u64())
                    .map(|x| ((x * 4 + 127) / 255) as u8)
                    .unwrap_or(prev.brightness.max(1));
                let is_rainbow = v
                    .get("effect")
                    .and_then(|e| e.as_str())
                    .map(|e| e.starts_with("rainbow_"))
                    .unwrap_or(prev.dazzle);
                let eff = v
                    .get("effect")
                    .and_then(|e| e.as_str())
                    .map(|e| e.strip_prefix("rainbow_").unwrap_or(e))
                    .and_then(MainLightEffect::from_name)
                    .unwrap_or(
                        if prev.effect == MainLightEffect::Off
                            || prev.effect == MainLightEffect::ScreenColor
                        {
                            MainLightEffect::AlwaysOn
                        } else {
                            prev.effect
                        },
                    );

                let next_cfg = LightSetting {
                    effect: eff,
                    speed: prev.speed,
                    brightness: bri_step.min(4),
                    option: 0,
                    dazzle: is_rainbow,
                    color: Rgb::new(r, g_c, b),
                };
                if let Ok(mut g) = ctx.state.write() {
                    g.requested_mode = LightingOwnerMode::Hardware;
                    g.main_light = next_cfg;
                }
                let _ = ctx.cmd_tx.send(HardwareCommand::ClearRamFrame);
                let _ = ctx.cmd_tx.send(HardwareCommand::SetMainLight(next_cfg));
                publish_full_mqtt_state(ctx, client, base).await;
            }
        }
        "/side_bar/set" => {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                let prev = ctx.state.read().expect("state lock").side_light;
                let state_on = v.get("state").and_then(|s| s.as_str()) != Some("OFF");
                let r = v
                    .pointer("/color/r")
                    .and_then(|x| x.as_u64())
                    .map(|x| x as u8)
                    .unwrap_or(prev.color.r);
                let g_c = v
                    .pointer("/color/g")
                    .and_then(|x| x.as_u64())
                    .map(|x| x as u8)
                    .unwrap_or(prev.color.g);
                let b = v
                    .pointer("/color/b")
                    .and_then(|x| x.as_u64())
                    .map(|x| x as u8)
                    .unwrap_or(prev.color.b);
                let bri_step = v
                    .get("brightness")
                    .and_then(|x| x.as_u64())
                    .map(|x| ((x * 4 + 127) / 255) as u8)
                    .unwrap_or(prev.brightness.max(1));
                let eff = if !state_on {
                    SideLightEffect::Off
                } else {
                    v.get("effect")
                        .and_then(|e| e.as_str())
                        .and_then(SideLightEffect::from_name)
                        .unwrap_or(if prev.effect == SideLightEffect::Off {
                            SideLightEffect::AlwaysOn
                        } else {
                            prev.effect
                        })
                };
                let next_cfg = SideLightSetting {
                    effect: eff,
                    speed: prev.speed,
                    brightness: bri_step.min(4),
                    option: 0,
                    dazzle: false,
                    color: Rgb::new(r, g_c, b),
                };
                if let Ok(mut g) = ctx.state.write() {
                    g.side_light = next_cfg;
                }
                let _ = ctx.cmd_tx.send(HardwareCommand::SetSideLight(next_cfg));
                publish_full_mqtt_state(ctx, client, base).await;
            }
        }
        "/alert_overlay/set" => {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                let state_on = v.get("state").and_then(|s| s.as_str()) != Some("OFF");
                let eff_str = v.get("effect").and_then(|e| e.as_str()).unwrap_or("pulse");
                let effect = if !state_on {
                    HaOverlayEffect::Clear
                } else {
                    match eff_str {
                        "blink" => HaOverlayEffect::Blink,
                        "solid" => HaOverlayEffect::Solid,
                        _ => HaOverlayEffect::Pulse,
                    }
                };
                let r = v
                    .pointer("/color/r")
                    .and_then(|x| x.as_u64())
                    .unwrap_or(255) as u8;
                let g_c = v.pointer("/color/g").and_then(|x| x.as_u64()).unwrap_or(30) as u8;
                let b = v.pointer("/color/b").and_then(|x| x.as_u64()).unwrap_or(0) as u8;
                let ov = HaZoneOverlay::from_slots(
                    0,
                    effect,
                    Rgb::new(r, g_c, b),
                    0,
                    &[0, 6, 12, 18, 24],
                );
                if let Ok(mut g) = ctx.state.write() {
                    g.upsert_overlay(ov);
                }
                let bri = v.get("brightness").and_then(|x| x.as_u64()).unwrap_or(255) as u8;
                let echo = json!({
                    "state": if state_on { "ON" } else { "OFF" },
                    "color_mode": "rgb",
                    "brightness": bri,
                    "color": { "r": r, "g": g_c, "b": b },
                    "effect": eff_str,
                });
                let _ = client
                    .publish(
                        format!("{base}/alert_overlay/state"),
                        QoS::AtLeastOnce,
                        true,
                        echo.to_string(),
                    )
                    .await;
            }
        }
        "/main_speed/set" => {
            if let Ok(val) = payload.parse::<u8>() {
                let speed_step = 5u8.saturating_sub(val).min(4);
                let mut prev = ctx.state.read().expect("state lock").main_light;
                prev.speed = speed_step;
                if let Ok(mut g) = ctx.state.write() {
                    g.requested_mode = LightingOwnerMode::Hardware;
                    g.main_light = prev;
                }
                let _ = ctx.cmd_tx.send(HardwareCommand::ClearRamFrame);
                let _ = ctx.cmd_tx.send(HardwareCommand::SetMainLight(prev));
                let _ = client
                    .publish(
                        format!("{base}/main_speed/state"),
                        QoS::AtLeastOnce,
                        true,
                        val.to_string(),
                    )
                    .await;
            }
        }
        "/side_speed/set" => {
            if let Ok(val) = payload.parse::<u8>() {
                let speed_step = 5u8.saturating_sub(val).min(4);
                let mut prev = ctx.state.read().expect("state lock").side_light;
                prev.speed = speed_step;
                if let Ok(mut g) = ctx.state.write() {
                    g.side_light = prev;
                }
                let _ = ctx.cmd_tx.send(HardwareCommand::SetSideLight(prev));
                let _ = client
                    .publish(
                        format!("{base}/side_speed/state"),
                        QoS::AtLeastOnce,
                        true,
                        val.to_string(),
                    )
                    .await;
            }
        }
        _ => {}
    }
}
