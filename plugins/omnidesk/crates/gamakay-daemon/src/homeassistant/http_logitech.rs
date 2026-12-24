use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use serde::Deserialize;
use serde_json::json;

use super::ApiContext;

pub(super) async fn handle_logitech_status(State(ctx): State<ApiContext>) -> impl IntoResponse {
    let guard = ctx.logitech.read().await;
    if let Some(ref ctrl) = *guard {
        let st = ctrl.status.read().await.clone();
        return (StatusCode::OK, Json(json!({ "ok": true, "mouse": st })));
    }
    (
        StatusCode::OK,
        Json(json!({
            "ok": false,
            "mouse": crate::logitech::LogitechMouseStatus {
                online: false,
                ..Default::default()
            }
        })),
    )
}

#[derive(Debug, Deserialize)]
pub(super) struct LogitechDpiRequest {
    dpi: u16,
}

pub(super) async fn handle_logitech_dpi(
    State(ctx): State<ApiContext>,
    Json(req): Json<LogitechDpiRequest>,
) -> impl IntoResponse {
    let guard = ctx.logitech.read().await;
    if let Some(ref ctrl) = *guard {
        match ctrl.set_dpi(req.dpi).await {
            Ok(()) => {
                let st = ctrl.status.read().await.clone();
                return (StatusCode::OK, Json(json!({ "ok": true, "mouse": st })));
            }
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": e })),
                );
            }
        }
    }
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "ok": false, "error": "Logitech mouse not connected" })),
    )
}

#[derive(Debug, Deserialize)]
pub(super) struct LogitechSmartShiftRequest {
    mode: Option<String>,
    sensitivity: Option<u8>,
}

pub(super) async fn handle_logitech_smartshift(
    State(ctx): State<ApiContext>,
    Json(req): Json<LogitechSmartShiftRequest>,
) -> impl IntoResponse {
    let guard = ctx.logitech.read().await;
    if let Some(ref ctrl) = *guard {
        if let Some(mode) = req.mode.as_deref() {
            let _ = ctrl.set_smartshift_mode(mode).await;
        }
        if let Some(sens) = req.sensitivity {
            let _ = ctrl.set_smartshift_sensitivity(sens).await;
        }
        let st = ctrl.status.read().await.clone();
        return (StatusCode::OK, Json(json!({ "ok": true, "mouse": st })));
    }
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "ok": false, "error": "Logitech mouse not connected" })),
    )
}

#[derive(Debug, Deserialize)]
pub(super) struct LogitechScrollInversionRequest {
    inverted: bool,
}

pub(super) async fn handle_logitech_scroll_inversion(
    State(ctx): State<ApiContext>,
    Json(req): Json<LogitechScrollInversionRequest>,
) -> impl IntoResponse {
    let guard = ctx.logitech.read().await;
    if let Some(ref ctrl) = *guard {
        match ctrl.set_scroll_inversion(req.inverted).await {
            Ok(()) => {
                let st = ctrl.status.read().await.clone();
                return (StatusCode::OK, Json(json!({ "ok": true, "mouse": st })));
            }
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": e })),
                );
            }
        }
    }
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "ok": false, "error": "Logitech mouse not connected" })),
    )
}

#[derive(Deserialize)]
pub(super) struct LogitechLedRequest {
    on: Option<bool>,
    brightness: Option<u8>,
    color: Option<String>,
}

pub(super) async fn handle_logitech_led(
    State(ctx): State<ApiContext>,
    Json(req): Json<LogitechLedRequest>,
) -> impl IntoResponse {
    let guard = ctx.logitech.read().await;
    if let Some(ref ctrl) = *guard {
        match ctrl.set_led(req.on, req.brightness, req.color.as_deref()).await {
            Ok(st) => {
                return (StatusCode::OK, Json(json!({ "ok": true, "mouse": st })));
            }
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "ok": false, "error": e })),
                );
            }
        }
    }
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "ok": false, "error": "Logitech mouse not connected" })),
    )
}

pub(super) async fn handle_logitech_buttons(State(ctx): State<ApiContext>) -> impl IntoResponse {
    let guard = ctx.logitech.read().await;
    if let Some(ref ctrl) = *guard {
        let buttons = ctrl.get_reprog_controls().await;
        return (
            StatusCode::OK,
            Json(json!({ "ok": true, "buttons": buttons })),
        );
    }
    (StatusCode::OK, Json(json!({ "ok": false, "buttons": [] })))
}
