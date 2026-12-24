use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use gamakay_protocol::Rgb;
use serde::Serialize;
use serde_json::json;

use super::ApiContext;
use super::types::{CaseLightRequest, PcActionRequest, StatusResponse};

pub(super) async fn handle_get_status(State(ctx): State<ApiContext>) -> Json<StatusResponse> {
    let g = ctx.state.read().expect("state lock");
    let (bat, online, model, usb_ver) = match g.last_identity {
        Some(ref id) => (
            id.battery_pct,
            id.is_online,
            id.model_name.clone(),
            Some(format!("0x{:04X}", id.usb_version)),
        ),
        None => (0, false, String::from("Disconnected"), None),
    };
    Json(StatusResponse {
        lighting_owner: g.effective_owner().as_str().to_owned(),
        requested_mode: g.requested_mode,
        win11_autonomous: g.win11_autonomous,
        active_profile: g.active_profile + 1,
        profile: g.active_profile + 1,
        polling_hz: g.polling_hz,
        battery_pct: bat,
        online,
        model_name: model,
        dev_id: 3138,
        usb_version: usb_ver,
        last_screen_message: g.last_screen_message.clone(),
        main_light: g.main_light,
        side_light: g.side_light,
        he_step_mm: 0.005,
        keyboards: g.connected_keyboards.clone(),
    })
}

pub(super) async fn handle_get_devices(State(ctx): State<ApiContext>) -> impl IntoResponse {
    let g = ctx.state.read().expect("state lock");
    (
        StatusCode::OK,
        Json(json!({
            "keyboards": g.connected_keyboards,
            "primary": g.last_identity,
        })),
    )
}

pub(super) async fn handle_get_config(State(ctx): State<ApiContext>) -> impl IntoResponse {
    let cfg = ctx.cfg.read().expect("cfg read").clone();
    (StatusCode::OK, Json(cfg))
}

pub(super) async fn handle_set_config(
    State(ctx): State<ApiContext>,
    Json(new_cfg): Json<crate::config::DaemonConfig>,
) -> impl IntoResponse {
    if let Some(ref path) = ctx.config_path
        && let Ok(toml_str) = new_cfg.to_pretty_toml()
    {
        let _ = std::fs::write(path, toml_str);
    }
    if let Ok(mut c) = ctx.cfg.write() {
        *c = new_cfg.clone();
    }
    if let Ok(mut s) = ctx.ambilight_state.write() {
        s.gamma = new_cfg.ambilight.gamma;
        s.smoothness = new_cfg.ambilight.smoothness;
        s.desk_glow = new_cfg.ambilight.desk_glow;
        s.black_bar_removal = new_cfg.ambilight.black_bar_removal;
        s.standby_mode = new_cfg.ambilight.standby_mode.clone();
        if let Some(c) = crate::ambilight::parse_hex_rgb(&new_cfg.ambilight.standby_color) {
            s.standby_color = c;
        }
        s.standby_brightness = new_cfg.ambilight.standby_brightness;
        s.standby_timeout_sec = new_cfg.ambilight.standby_timeout_sec.max(1);
        s.standby_time_adaptive = new_cfg.ambilight.standby_time_adaptive;
        s.daylight_auto_schedule = new_cfg.ambilight.daylight_auto_schedule;
        s.boot_mode = new_cfg.ambilight.boot_mode.clone();
        s.reverse_order = new_cfg.ambilight.reverse_order;
        s.over_brighten = new_cfg.ambilight.over_brighten;
        s.luminosity_threshold = new_cfg.ambilight.luminosity_threshold;
        s.pending_standby_sync = true;
    }
    (
        StatusCode::OK,
        Json(json!({"ok": true, "message": "Configuration saved successfully"})),
    )
}

#[derive(Serialize)]
struct DetectedPortInfo {
    port_name: String,
    port_type: String,
}

pub(super) async fn handle_get_serial_ports() -> impl IntoResponse {
    let mut out = Vec::new();
    if let Ok(ports) = serialport::available_ports() {
        for p in ports {
            let pt = match p.port_type {
                serialport::SerialPortType::UsbPort(info) => {
                    format!("USB (VID: {:04x}, PID: {:04x})", info.vid, info.pid)
                }
                serialport::SerialPortType::PciPort => "PCI".to_string(),
                serialport::SerialPortType::BluetoothPort => "Bluetooth".to_string(),
                serialport::SerialPortType::Unknown => "Serial".to_string(),
            };
            out.push(DetectedPortInfo {
                port_name: p.port_name,
                port_type: pt,
            });
        }
    }
    (StatusCode::OK, Json(json!({"ports": out})))
}

pub(super) async fn handle_pc_action(Json(req): Json<PcActionRequest>) -> impl IntoResponse {
    let ok = match req.action.trim().to_ascii_lowercase().as_str() {
        "lock" => crate::windows_pc::lock_workstation(),
        "sleep" => crate::windows_pc::sleep_system(),
        "restart" => crate::windows_pc::restart_system(),
        "shutdown" => crate::windows_pc::shutdown_system(),
        "screen_off" => {
            crate::windows_pc::set_monitor_power(false);
            true
        }
        "volume_up" | "volume_down" | "media_play_pause" => {
            #[cfg(target_os = "windows")]
            unsafe {
                use windows::Win32::UI::Input::KeyboardAndMouse::{
                    KEYEVENTF_KEYUP, VK_MEDIA_PLAY_PAUSE, VK_VOLUME_DOWN, VK_VOLUME_UP, keybd_event,
                };
                let vk = match req.action.trim().to_ascii_lowercase().as_str() {
                    "volume_up" => VK_VOLUME_UP.0 as u8,
                    "volume_down" => VK_VOLUME_DOWN.0 as u8,
                    _ => VK_MEDIA_PLAY_PAUSE.0 as u8,
                };
                keybd_event(vk, 0, Default::default(), 0);
                keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
            }
            true
        }
        _ => false,
    };
    (
        StatusCode::OK,
        Json(json!({"ok": ok, "action": req.action})),
    )
}

pub(super) async fn handle_set_case_light(
    State(ctx): State<ApiContext>,
    Json(req): Json<CaseLightRequest>,
) -> impl IntoResponse {
    let (on, r, g, b) = {
        let mut s = ctx.ambilight_state.write().expect("ambilight lock");
        let on = req.power.unwrap_or(!s.case_power);
        s.case_power = on;
        let r = req.r.unwrap_or(s.case_color.r);
        let g = req.g.unwrap_or(s.case_color.g);
        let b = req.b.unwrap_or(s.case_color.b);
        if req.r.is_some() || req.g.is_some() || req.b.is_some() {
            s.case_sync = false;
            s.case_color = Rgb::new(r, g, b);
        }
        (on, r, g, b)
    };
    crate::windows_pc::set_case_lighting(r, g, b, on);
    (
        StatusCode::OK,
        Json(json!({"ok": true, "power": on, "r": r, "g": g, "b": b})),
    )
}
