use std::time::Duration;

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use gamakay_protocol::Rgb;
use serde::Deserialize;
use serde_json::json;

use crate::config::LightingOwnerMode;

use super::ApiContext;
use super::types::{
    AmbilightModeRequest, AmbilightNotifyRequest, AmbilightTuningRequest,
    PowerToggleRequest,
};

pub(super) async fn handle_set_ambilight_power(
    State(ctx): State<ApiContext>,
    Json(req): Json<PowerToggleRequest>,
) -> impl IntoResponse {
    let new_p = {
        let mut s = ctx.ambilight_state.write().expect("ambilight lock");
        let target = req.power.unwrap_or(!s.power);
        s.power = target;
        target
    };
    (StatusCode::OK, Json(json!({"ok": true, "power": new_p})))
}

pub(super) async fn handle_set_ambilight_desk_glow(
    State(ctx): State<ApiContext>,
    Json(req): Json<PowerToggleRequest>,
) -> impl IntoResponse {
    let new_g = {
        let mut s = ctx.ambilight_state.write().expect("ambilight lock");
        let target = req.power.unwrap_or(!s.desk_glow);
        s.desk_glow = target;
        target
    };
    (
        StatusCode::OK,
        Json(json!({"ok": true, "desk_glow": new_g})),
    )
}

pub(super) async fn handle_ambilight_mode(
    State(ctx): State<ApiContext>,
    Json(req): Json<AmbilightModeRequest>,
) -> impl IntoResponse {
    let mode = crate::ambilight::AmbilightMode::from_str(&req.mode);
    if let Ok(mut s) = ctx.ambilight_state.write() {
        s.mode = mode;
        s.power = true;
    }
    if mode == crate::ambilight::AmbilightMode::ScreenMirror
        && let Ok(mut g) = ctx.state.write()
    {
        g.requested_mode = LightingOwnerMode::ScreenAmbilight;
    }
    (
        StatusCode::OK,
        Json(json!({"ok": true, "mode": mode.as_str()})),
    )
}

pub(super) async fn handle_ambilight_tuning(
    State(ctx): State<ApiContext>,
    Json(req): Json<AmbilightTuningRequest>,
) -> impl IntoResponse {
    if let Ok(mut s) = ctx.ambilight_state.write() {
        if let Some(g) = req.gamma {
            s.gamma = g.clamp(0.1, 10.0);
        }
        if let Some(sm) = req.smoothness {
            s.smoothness = sm;
        }
        if let Some(bbr) = req.black_bar_removal {
            s.black_bar_removal = bbr;
        }
        if let Some(rev) = req.reverse_order {
            s.reverse_order = rev;
        }
        if let Some(ob) = req.over_brighten {
            s.over_brighten = ob.min(100);
        }
        if let Some(lt) = req.luminosity_threshold {
            s.luminosity_threshold = lt.min(50);
        }
    }
    if let Ok(mut cfg) = ctx.cfg.write() {
        if let Some(rev) = req.reverse_order {
            cfg.ambilight.reverse_order = rev;
        }
        if let Some(ob) = req.over_brighten {
            cfg.ambilight.over_brighten = ob.min(100);
        }
        if let Some(lt) = req.luminosity_threshold {
            cfg.ambilight.luminosity_threshold = lt.min(50);
        }
        if (req.reverse_order.is_some()
            || req.over_brighten.is_some()
            || req.luminosity_threshold.is_some())
            && let Some(ref path) = ctx.config_path
            && let Ok(toml_str) = cfg.to_pretty_toml()
        {
            let _ = std::fs::write(path, toml_str);
        }
    }
    (StatusCode::OK, Json(json!({"ok": true})))
}

pub(super) async fn handle_ambilight_identify(State(ctx): State<ApiContext>) -> impl IntoResponse {
    if let Ok(mut s) = ctx.ambilight_state.write() {
        s.trigger_identify(Duration::from_secs(3));
    }
    (
        StatusCode::OK,
        Json(json!({"ok": true, "message": "Ambilight identification triggered"})),
    )
}

pub(super) async fn handle_ambilight_notify(
    State(ctx): State<ApiContext>,
    Json(req): Json<AmbilightNotifyRequest>,
) -> impl IntoResponse {
    let color = Rgb::new(
        req.r.unwrap_or(0),
        req.g.unwrap_or(180),
        req.b.unwrap_or(255),
    );
    let dur = Duration::from_millis(req.duration_ms.unwrap_or(2000).clamp(200, 15_000));
    let top_only = req.top_only.unwrap_or(true);
    if let Ok(mut s) = ctx.ambilight_state.write() {
        s.trigger_notify(color, dur, top_only);
    }
    (
        StatusCode::OK,
        Json(
            json!({"ok": true, "r": color.r, "g": color.g, "b": color.b, "duration_ms": dur.as_millis()}),
        ),
    )
}

pub(super) async fn handle_ambilight_status(State(ctx): State<ApiContext>) -> impl IntoResponse {
    if let Ok(s) = ctx.ambilight_state.read() {
        let solar = crate::ambilight::current_solar_schedule(s.standby_brightness);
        return Json(json!({
            "ok": true,
            "power": s.power,
            "mode": s.mode.as_str(),
            "brightness": s.brightness,
            "gamma": s.gamma,
            "smoothness": s.smoothness,
            "desk_glow": s.desk_glow,
            "black_bar_removal": s.black_bar_removal,
            "standby_mode": s.standby_mode,
            "standby_color": crate::ambilight::format_hex_rgb(s.standby_color),
            "standby_brightness": s.standby_brightness,
            "standby_timeout_sec": s.standby_timeout_sec,
            "standby_time_adaptive": s.standby_time_adaptive,
            "daylight_auto_schedule": s.daylight_auto_schedule,
            "boot_mode": s.boot_mode,
            "reverse_order": s.reverse_order,
            "over_brighten": s.over_brighten,
            "luminosity_threshold": s.luminosity_threshold,
            "solar": solar,
            "moodlight_color": {
                "r": s.moodlight_color.r,
                "g": s.moodlight_color.g,
                "b": s.moodlight_color.b,
            },
        }));
    }
    Json(json!({ "ok": false }))
}

#[derive(Debug, Deserialize)]
pub(super) struct AmbilightColorRequest {
    r: Option<u8>,
    g: Option<u8>,
    b: Option<u8>,
    brightness: Option<u8>,
    switch_mode: Option<bool>,
}

pub(super) async fn handle_ambilight_color(
    State(ctx): State<ApiContext>,
    Json(req): Json<AmbilightColorRequest>,
) -> impl IntoResponse {
    if let Ok(mut s) = ctx.ambilight_state.write() {
        if let (Some(r), Some(g), Some(b)) = (req.r, req.g, req.b) {
            s.moodlight_color = Rgb::new(r, g, b);
        }
        if let Some(bri) = req.brightness {
            s.brightness = bri.min(100);
        }
        if req.switch_mode.unwrap_or(true) && req.r.is_some() {
            s.mode = crate::ambilight::AmbilightMode::Moodlight;
            s.power = true;
        }
    }
    (StatusCode::OK, Json(json!({ "ok": true })))
}

#[derive(Debug, Deserialize)]
pub(super) struct AmbilightStandbyRequest {
    standby_mode: Option<String>,
    standby_color: Option<String>,
    standby_brightness: Option<u8>,
    standby_timeout_sec: Option<u8>,
    standby_time_adaptive: Option<bool>,
    boot_mode: Option<String>,
}

pub(super) async fn handle_ambilight_standby(
    State(ctx): State<ApiContext>,
    Json(req): Json<AmbilightStandbyRequest>,
) -> impl IntoResponse {
    if let Ok(mut s) = ctx.ambilight_state.write() {
        if let Some(ref m) = req.standby_mode {
            s.standby_mode = m.clone();
        }
        if let Some(ref hex) = req.standby_color
            && let Some(rgb) = crate::ambilight::parse_hex_rgb(hex)
        {
            s.standby_color = rgb;
        }
        if let Some(bri) = req.standby_brightness {
            s.standby_brightness = bri;
        }
        if let Some(t) = req.standby_timeout_sec {
            s.standby_timeout_sec = t.max(1);
        }
        if let Some(adapt) = req.standby_time_adaptive {
            s.standby_time_adaptive = adapt;
        }
        if let Some(ref bm) = req.boot_mode {
            s.boot_mode = bm.clone();
        }
        s.pending_standby_sync = true;
    }

    if let Ok(mut cfg) = ctx.cfg.write() {
        if let Some(m) = req.standby_mode {
            cfg.ambilight.standby_mode = m;
        }
        if let Some(hex) = req.standby_color {
            cfg.ambilight.standby_color = hex;
        }
        if let Some(bri) = req.standby_brightness {
            cfg.ambilight.standby_brightness = bri;
        }
        if let Some(t) = req.standby_timeout_sec {
            cfg.ambilight.standby_timeout_sec = t.max(1);
        }
        if let Some(adapt) = req.standby_time_adaptive {
            cfg.ambilight.standby_time_adaptive = adapt;
        }
        if let Some(bm) = req.boot_mode {
            cfg.ambilight.boot_mode = bm;
        }
        if let Some(ref path) = ctx.config_path
            && let Ok(toml_str) = cfg.to_pretty_toml()
        {
            let _ = std::fs::write(path, toml_str);
        }
    }

    (StatusCode::OK, Json(json!({ "ok": true })))
}

#[derive(Debug, Deserialize)]
pub(super) struct AmbilightScheduleRequest {
    daylight_auto_schedule: bool,
}

pub(super) async fn handle_ambilight_schedule(
    State(ctx): State<ApiContext>,
    Json(req): Json<AmbilightScheduleRequest>,
) -> impl IntoResponse {
    if let Ok(mut s) = ctx.ambilight_state.write() {
        s.daylight_auto_schedule = req.daylight_auto_schedule;
        if req.daylight_auto_schedule {
            let solar = crate::ambilight::current_solar_schedule(s.standby_brightness);
            s.power = !solar.is_daylight;
        }
    }

    if let Ok(mut cfg) = ctx.cfg.write() {
        cfg.ambilight.daylight_auto_schedule = req.daylight_auto_schedule;
        if let Some(ref path) = ctx.config_path
            && let Ok(toml_str) = cfg.to_pretty_toml()
        {
            let _ = std::fs::write(path, toml_str);
        }
    }

    (StatusCode::OK, Json(json!({ "ok": true })))
}
