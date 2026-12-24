use std::time::Duration;

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use gamakay_protocol::{Rgb, ScreenCard, ScreenOrientation};
use serde::Deserialize;
use serde_json::json;

use crate::lighting_bridge::HardwareCommand;

use super::ApiContext;
use super::types::{DateFormatRequest, LiveCardRequest, ScreenCardRequest};

pub(super) async fn handle_screen_card(
    State(ctx): State<ApiContext>,
    Json(req): Json<ScreenCardRequest>,
) -> impl IntoResponse {
    let accent_color = Rgb::from_hex(&req.accent).unwrap_or(Rgb::new(0, 190, 255));
    let card = ScreenCard {
        title: req.title.clone(),
        value: req.value.clone(),
        subtitle: req.subtitle,
        footer: req.footer,
        accent_color,
        ..ScreenCard::default()
    };
    if let Ok(mut g) = ctx.state.write() {
        g.last_screen_message = format!("{}: {}", req.title, req.value);
    }

    let orientation = req
        .orientation
        .as_deref()
        .map(ScreenOrientation::from_name)
        .unwrap_or(ScreenOrientation::Normal);

    let frame = card.render_rgb565_oriented(orientation);
    let mut uploaded = false;
    if let Some(slot) = req.upload_slot
        && slot <= 4
        && req.confirm_flash_write
    {
        let _ = ctx.cmd_tx.send(HardwareCommand::UploadScreenCard {
            card,
            slot,
            orientation,
        });
        uploaded = true;
    }
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "rgb565_bytes": frame.len(),
            "uploaded_to_flash": uploaded,
            "orientation": orientation.as_str(),
        })),
    )
}

pub(super) async fn handle_screen_reset_clock(State(ctx): State<ApiContext>) -> impl IntoResponse {
    if let Ok(mut g) = ctx.state.write() {
        g.auto_live_tft_theme = None;
    }
    let _ = ctx.cmd_tx.send(HardwareCommand::ResetScreenToClock);
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "message": "Screen reset to native real-time clock and status display",
        })),
    )
}

pub fn build_live_card(theme: &str) -> ScreenCard {
    let m = crate::windows_pc::gather_host_metrics();
    let ts = crate::lighting_bridge::now_rtc_timestamp();

    match theme {
        "ha" => ScreenCard {
            title: "HOME ASSISTANT".to_string(),
            value: "SMART HOME".to_string(),
            subtitle: "Fabian-PC • Tailnet OK".to_string(),
            footer: format!(
                "{:02}.{:02}.{:04} • {:02}:{:02}",
                ts.day, ts.month, ts.year, ts.hour, ts.minute
            ),
            accent_color: Rgb::new(16, 185, 129),
            ..ScreenCard::default()
        },
        "clock" => ScreenCard {
            title: "SYSTEM ZEIT".to_string(),
            value: format!("{:02}:{:02}", ts.hour, ts.minute),
            subtitle: format!("{:02}.{:02}.{:04}", ts.day, ts.month, ts.year),
            footer: format!(
                "{:.0}% CPU • {:.0}°C",
                m.cpu_usage_pct,
                m.gpu_temp_c.unwrap_or(45.0)
            ),
            accent_color: Rgb::new(14, 165, 233),
            ..ScreenCard::default()
        },
        _ => ScreenCard {
            title: "FABIAN-PC • RTX 3060".to_string(),
            value: format!(
                "{:.0}% • {:.0}°C",
                m.cpu_usage_pct,
                m.gpu_temp_c.unwrap_or(45.0)
            ),
            subtitle: format!(
                "RAM {:.1}/{:.1} GB",
                m.ram_total_gb - m.ram_free_gb,
                m.ram_total_gb
            ),
            footer: format!(
                "SSD {:.0} GB • {:02}:{:02}",
                m.disk_free_gb, ts.hour, ts.minute
            ),
            accent_color: Rgb::new(0, 190, 255),
            ..ScreenCard::default()
        },
    }
}

pub fn spawn_live_tft_worker(ctx: ApiContext) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        let mut last_rendered: Option<(String, String, String, String)> = None;
        loop {
            let (theme_opt, orientation, online) = if let Ok(g) = ctx.state.read() {
                (
                    g.auto_live_tft_theme.clone(),
                    g.auto_live_tft_orientation,
                    g.last_identity.is_some(),
                )
            } else {
                (None, ScreenOrientation::Normal, false)
            };

            if online
                && !crate::windows_pc::is_user_idle(15)
                && let Some(theme) = theme_opt
                && let Ok(card) = tokio::task::spawn_blocking(move || build_live_card(&theme)).await
            {
                let key = (
                    card.title.clone(),
                    card.value.clone(),
                    card.subtitle.clone(),
                    card.footer.clone(),
                );
                if last_rendered.as_ref() != Some(&key) {
                    last_rendered = Some(key);
                    let _ = ctx.cmd_tx.send(HardwareCommand::UploadScreenCard {
                        card,
                        slot: 0,
                        orientation,
                    });
                }
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
}

pub(super) async fn handle_screen_live_card(
    State(ctx): State<ApiContext>,
    Json(req): Json<LiveCardRequest>,
) -> impl IntoResponse {
    let theme = req.theme.as_deref().unwrap_or("pc");
    let card = build_live_card(theme);

    let orientation = req
        .orientation
        .as_deref()
        .map(ScreenOrientation::from_name)
        .unwrap_or(ScreenOrientation::Normal);

    if let Ok(mut g) = ctx.state.write() {
        g.auto_live_tft_theme = Some(theme.to_string());
        g.auto_live_tft_orientation = orientation;
    }

    let _ = ctx.cmd_tx.send(HardwareCommand::UploadScreenCard {
        card: card.clone(),
        slot: 0,
        orientation,
    });

    let png_data_url = card
        .render_png_bytes(orientation)
        .ok()
        .map(|b| format!("data:image/png;base64,{}", encode_base64(&b)));

    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "theme": theme,
            "title": card.title,
            "value": card.value,
            "subtitle": card.subtitle,
            "footer": card.footer,
            "png_data_url": png_data_url,
        })),
    )
}

#[derive(Debug, Deserialize)]
pub(super) struct PreviewCardRequest {
    title: Option<String>,
    value: Option<String>,
    subtitle: Option<String>,
    footer: Option<String>,
    accent_hex: Option<String>,
    bg_hex: Option<String>,
    orientation: Option<String>,
}

pub(super) async fn handle_screen_preview(Json(req): Json<PreviewCardRequest>) -> impl IntoResponse {
    let accent_color = req
        .accent_hex
        .as_deref()
        .and_then(|s| Rgb::from_hex(s).ok())
        .unwrap_or(Rgb::new(0, 190, 255));
    let bg_color = req
        .bg_hex
        .as_deref()
        .and_then(|s| Rgb::from_hex(s).ok())
        .unwrap_or(Rgb::new(14, 18, 28));
    let card = ScreenCard {
        title: req.title.unwrap_or_else(|| "FABIAN-PC".to_string()),
        value: req.value.unwrap_or_else(|| "READY".to_string()),
        subtitle: req.subtitle.unwrap_or_default(),
        footer: req.footer.unwrap_or_default(),
        accent_color,
        bg_color,
    };
    let orientation = req
        .orientation
        .as_deref()
        .map(ScreenOrientation::from_name)
        .unwrap_or(ScreenOrientation::Normal);
    match card.render_png_bytes(orientation) {
        Ok(bytes) => (
            StatusCode::OK,
            Json(json!({
                "ok": true,
                "png_data_url": format!("data:image/png;base64,{}", encode_base64(&bytes)),
            })),
        ),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "ok": false, "error": e.to_string() })),
        ),
    }
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = if chunk.len() > 1 {
            u32::from(chunk[1])
        } else {
            0
        };
        let b2 = if chunk.len() > 2 {
            u32::from(chunk[2])
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub(super) async fn handle_screen_sync_clock(State(ctx): State<ApiContext>) -> impl IntoResponse {
    let fmt = ctx
        .state
        .read()
        .expect("state lock")
        .tft_date_format
        .clone();
    let mut ts = crate::lighting_bridge::now_rtc_timestamp();
    ts.date_format = match fmt.as_str() {
        "DD.MM.YYYY" => 1,
        "YYYY-MM-DD" => 2,
        "MM/DD/YYYY" => 3,
        _ => 0,
    };
    let _ = ctx.cmd_tx.send(HardwareCommand::SyncClock(ts));
    (
        StatusCode::OK,
        Json(json!({"ok": true, "message": "Systemuhr synchronisiert"})),
    )
}

pub(super) async fn handle_screen_date_format(
    State(ctx): State<ApiContext>,
    Json(req): Json<DateFormatRequest>,
) -> impl IntoResponse {
    if let Ok(mut g) = ctx.state.write() {
        g.tft_date_format = req.format.clone();
    }
    let mut ts = crate::lighting_bridge::now_rtc_timestamp();
    ts.date_format = match req.format.as_str() {
        "DD.MM.YYYY" => 1,
        "YYYY-MM-DD" => 2,
        "MM/DD/YYYY" => 3,
        _ => 0,
    };
    let _ = ctx.cmd_tx.send(HardwareCommand::SyncClock(ts));
    (
        StatusCode::OK,
        Json(json!({"ok": true, "format": req.format})),
    )
}
