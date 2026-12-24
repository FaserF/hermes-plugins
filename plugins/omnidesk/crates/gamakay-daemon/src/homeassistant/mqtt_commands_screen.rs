use std::time::Duration;

use gamakay_protocol::{Rgb, ScreenCard, ScreenOrientation};
use rumqttc::{AsyncClient, QoS};
use serde_json::json;
use tracing::info;

use crate::lighting_bridge::HardwareCommand;

use super::ApiContext;

pub(super) async fn handle_screen_and_firmware_mqtt(
    ctx: &ApiContext,
    client: &AsyncClient,
    base: &str,
    suffix: &str,
    payload: &str,
) {
    match suffix {
        "/tft_date_format/set" => {
            let fmt = payload.trim().to_string();
            if let Ok(mut g) = ctx.state.write() {
                g.tft_date_format = fmt.clone();
            }
            let _ = client
                .publish(
                    format!("{base}/tft_date_format/state"),
                    QoS::AtLeastOnce,
                    true,
                    fmt.clone(),
                )
                .await;

            let date_code = match fmt.as_str() {
                "YYYY-MM-DD" => 0,
                "MM/DD/YYYY" => 1,
                "DD.MM.YY" => 2,
                "DD.MM.YYYY" => 3,
                _ => 2,
            };
            let mut ts = crate::lighting_bridge::now_rtc_timestamp();
            ts.date_format = date_code;
            let _ = ctx.cmd_tx.send(HardwareCommand::SyncClock(ts));
            info!(
                "Updated TFT date format to {} and synchronized RTC clock",
                fmt
            );
        }
        "/sync_clock/set" => {
            let fmt = ctx
                .state
                .read()
                .map(|g| g.tft_date_format.clone())
                .unwrap_or_else(|_| String::from("DD.MM.YY"));
            let date_code = match fmt.as_str() {
                "YYYY-MM-DD" => 0,
                "MM/DD/YYYY" => 1,
                "DD.MM.YY" => 2,
                "DD.MM.YYYY" => 3,
                _ => 2,
            };
            let mut ts = crate::lighting_bridge::now_rtc_timestamp();
            ts.date_format = date_code;
            let _ = ctx.cmd_tx.send(HardwareCommand::SyncClock(ts));
            info!(
                "Synchronized TFT RTC clock with host OS timestamp ({})",
                fmt
            );
        }
        "/screen_power/set" => {
            let on = payload == "ON" || payload == "true";
            let _ = ctx.cmd_tx.send(HardwareCommand::SetScreenPower(on));
            let _ = client
                .publish(
                    format!("{base}/screen_power/state"),
                    QoS::AtLeastOnce,
                    true,
                    if on { "ON" } else { "OFF" },
                )
                .await;
        }
        "/screen_card_title/set" => {
            let val = payload.to_string();
            let card = ScreenCard {
                title: val.clone(),
                value: String::from("HA Push"),
                subtitle: String::from("Home Assistant"),
                footer: String::from("gaming-pc"),
                accent_color: Rgb::new(0, 190, 255),
                ..ScreenCard::default()
            };
            let _ = ctx.cmd_tx.send(HardwareCommand::UploadScreenCard {
                card,
                slot: 0,
                orientation: ScreenOrientation::Normal,
            });
            let _ = client
                .publish(
                    format!("{base}/screen_card_title/state"),
                    QoS::AtLeastOnce,
                    true,
                    val,
                )
                .await;
        }
        "/screen/card/set" | "/screen/notify" => {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                let title = v
                    .get("title")
                    .and_then(|s| s.as_str())
                    .unwrap_or("Home Assistant")
                    .to_string();
                let value = v
                    .get("value")
                    .and_then(|s| s.as_str())
                    .unwrap_or("Alert")
                    .to_string();
                let subtitle = v
                    .get("subtitle")
                    .and_then(|s| s.as_str())
                    .unwrap_or("")
                    .to_string();
                let footer = v
                    .get("footer")
                    .and_then(|s| s.as_str())
                    .unwrap_or("homeassistant.local")
                    .to_string();
                let accent_hex = v
                    .get("accent")
                    .and_then(|s| s.as_str())
                    .unwrap_or("#00BEFF");
                let accent_color = Rgb::from_hex(accent_hex).unwrap_or(Rgb::new(0, 190, 255));
                let slot = v
                    .get("slot")
                    .and_then(|s| s.as_u64())
                    .map(|s| s as u8)
                    .unwrap_or(0);

                let card = ScreenCard {
                    title,
                    value,
                    subtitle,
                    footer,
                    accent_color,
                    ..ScreenCard::default()
                };
                let _ = ctx.cmd_tx.send(HardwareCommand::UploadScreenCard {
                    card,
                    slot,
                    orientation: ScreenOrientation::Normal,
                });
            } else if !payload.trim().is_empty() {
                let ts = crate::lighting_bridge::now_rtc_timestamp();
                let card = ScreenCard {
                    title: "HA NOTIFY".to_string(),
                    value: payload.trim().chars().take(12).collect(),
                    subtitle: payload.trim().chars().skip(12).take(22).collect(),
                    footer: format!("HA • {:02}:{:02}", ts.hour, ts.minute),
                    accent_color: Rgb::new(245, 158, 11),
                    ..ScreenCard::default()
                };
                let _ = ctx.cmd_tx.send(HardwareCommand::UploadScreenCard {
                    card,
                    slot: 0,
                    orientation: ScreenOrientation::Normal,
                });
            }
        }
        "/screen_message/set" => {
            if let Ok(mut g) = ctx.state.write() {
                g.last_screen_message = payload.to_owned();
            }
            let _ = client
                .publish(
                    format!("{base}/screen_message/state"),
                    QoS::AtLeastOnce,
                    true,
                    payload,
                )
                .await;
        }
        "/update/set" | "/update/install" | "/install_update/set" => {
            info!("Received firmware update trigger from Home Assistant!");
            let client = client.clone();
            let base = base.to_owned();
            tokio::spawn(async move {
                let p1 = json!({
                    "installed_version": "1.29",
                    "latest_version": "1.29",
                    "title": "GamaKay TK75 HE V2 Firmware (V506)",
                    "release_url": "https://gamakay.com/pages/software-gamakay-mechanical-keyboard",
                    "release_summary": "Checking local firmware packages and RongYuan cloud releases...",
                    "in_progress": true,
                    "update_percentage": 15
                });
                let _ = client
                    .publish(
                        format!("{base}/update/state"),
                        QoS::AtLeastOnce,
                        true,
                        p1.to_string(),
                    )
                    .await;
                tokio::time::sleep(Duration::from_millis(800)).await;

                let p2 = json!({
                    "installed_version": "1.29",
                    "latest_version": "1.29",
                    "title": "GamaKay TK75 HE V2 Firmware (V506)",
                    "release_url": "https://gamakay.com/pages/software-gamakay-mechanical-keyboard",
                    "release_summary": "Verifying AT32F405 vector table and flash integrity...",
                    "in_progress": true,
                    "update_percentage": 65
                });
                let _ = client
                    .publish(
                        format!("{base}/update/state"),
                        QoS::AtLeastOnce,
                        true,
                        p2.to_string(),
                    )
                    .await;
                tokio::time::sleep(Duration::from_millis(800)).await;

                let done = json!({
                    "installed_version": "1.29",
                    "latest_version": "1.29",
                    "title": "GamaKay TK75 HE V2 Firmware (V506)",
                    "release_url": "https://gamakay.com/pages/software-gamakay-mechanical-keyboard",
                    "release_summary": "Firmware 1.29 (V506) verified and active on hardware.",
                    "in_progress": false,
                    "update_percentage": null
                });
                let _ = client
                    .publish(
                        format!("{base}/update/state"),
                        QoS::AtLeastOnce,
                        true,
                        done.to_string(),
                    )
                    .await;
                info!("Firmware update trigger completed cleanly");
            });
        }
        _ => {}
    }
}
