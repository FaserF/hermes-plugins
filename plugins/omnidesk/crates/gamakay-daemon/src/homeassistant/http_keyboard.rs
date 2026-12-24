use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use gamakay_protocol::{
    HaKeyEvent, HaKeyEventType, KeyAssignment, KeyMagnetismConfig, KeyMagnetismMode,
    PollingRate,
};
use serde_json::json;

use crate::lighting_bridge::{DaemonEvent, HardwareCommand};

use super::ApiContext;
use super::types::{
    BindKeyRequest, FirmwareInspectRequest, GetHeConfigRequest, PollingRequest,
    ProfileRequest, SetHeConfigRequest, TriggerHaKeyRequest,
};

pub(super) async fn handle_trigger_firmware_update(State(ctx): State<ApiContext>) -> impl IntoResponse {
    let _ = ctx.event_tx.send(DaemonEvent::Telemetry {
        battery_pct: 100,
        online: true,
        profile: 1,
        polling_hz: 8000,
        lighting_owner: "firmware_check".into(),
    });
    (
        StatusCode::NOT_IMPLEMENTED,
        Json(json!({
            "ok": false,
            "installed_version": "1.29",
            "status": "Remote firmware flashing is disabled over HTTP for hardware safety; use /api/firmware/inspect first."
        })),
    )
}

pub(super) async fn handle_set_profile(
    State(ctx): State<ApiContext>,
    Json(req): Json<ProfileRequest>,
) -> impl IntoResponse {
    if !(1..=4).contains(&req.profile) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Profile must be 1..=4"})),
        );
    }
    let _ = ctx
        .cmd_tx
        .send(HardwareCommand::SetProfile(req.profile - 1));
    (
        StatusCode::OK,
        Json(json!({"ok": true, "profile": req.profile})),
    )
}

pub(super) async fn handle_set_polling(
    State(ctx): State<ApiContext>,
    Json(req): Json<PollingRequest>,
) -> impl IntoResponse {
    let Some(rate) = PollingRate::from_hz(req.hz) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Unsupported polling rate"})),
        );
    };
    let _ = ctx.cmd_tx.send(HardwareCommand::SetPollingRate(rate));
    (
        StatusCode::OK,
        Json(json!({"ok": true, "hz": rate.as_hz()})),
    )
}

pub(super) async fn handle_keyboard_layout() -> impl IntoResponse {
    use gamakay_protocol::layout_tk75_iso::{TK75_ISO_KEYS, UI_CANVAS_HEIGHT, UI_CANVAS_WIDTH};
    Json(json!({
        "ok": true,
        "width": UI_CANVAS_WIDTH,
        "height": UI_CANVAS_HEIGHT,
        "keys": TK75_ISO_KEYS.as_slice(),
    }))
}

pub(super) async fn handle_trigger_ha_key(
    State(ctx): State<ApiContext>,
    Json(req): Json<TriggerHaKeyRequest>,
) -> impl IntoResponse {
    let ev = HaKeyEvent {
        action_id: req.action_id,
        event_type: if req.long_press {
            HaKeyEventType::LongPress
        } else {
            HaKeyEventType::Press
        },
        active_layer: 0,
    };
    let _ = ctx.event_tx.send(DaemonEvent::SmartHomeKey(ev));
    (StatusCode::OK, Json(json!({"ok": true, "event": ev})))
}

pub(super) async fn handle_get_he_config(
    State(ctx): State<ApiContext>,
    axum::extract::Query(query): axum::extract::Query<GetHeConfigRequest>,
) -> impl IntoResponse {
    let slot = query.slot.unwrap_or(14); // Default to WASD/W
    let st = ctx.state.read().expect("state lock");
    if let Some(cfg) = st.magnetism_configs.iter().find(|c| c.matrix_slot == slot) {
        return (
            StatusCode::OK,
            Json(json!({
                "matrixSlot": cfg.matrix_slot,
                "mode": format!("{:?}", cfg.mode),
                "rapidTrigger": cfg.rapid_trigger,
                "actuationMm": cfg.actuation_mm,
                "releaseMm": cfg.release_mm,
                "rtPressMm": cfg.rt_press_mm,
                "rtLiftMm": cfg.rt_lift_mm,
                "topDeadzoneMm": cfg.top_deadzone_mm,
                "bottomDeadzoneMm": cfg.bottom_deadzone_mm,
            })),
        );
    }
    (
        StatusCode::OK,
        Json(json!({
            "matrixSlot": slot,
            "mode": "Normal",
            "rapidTrigger": false,
            "actuationMm": 2.0,
            "releaseMm": 2.0,
            "rtPressMm": 0.3,
            "rtLiftMm": 0.3,
            "topDeadzoneMm": 0.0,
            "bottomDeadzoneMm": 0.3,
        })),
    )
}

pub(super) async fn handle_set_he_config(
    State(ctx): State<ApiContext>,
    Json(req): Json<SetHeConfigRequest>,
) -> impl IntoResponse {
    let slot = req.cfg.matrix_slot.unwrap_or(0) as u8;
    let parsed_mode = match req.cfg.mode.trim().to_ascii_lowercase().as_str() {
        "dks" => KeyMagnetismMode::Dks,
        "mod_tap" | "modtap" => KeyMagnetismMode::ModTap,
        "toggle_hold" | "togglehold" => KeyMagnetismMode::ToggleHold,
        "toggle_dots" | "toggledots" => KeyMagnetismMode::ToggleDots,
        "snap_tap" | "snaptap" => KeyMagnetismMode::SnapTap,
        _ => KeyMagnetismMode::Normal,
    };
    let config = KeyMagnetismConfig {
        matrix_slot: slot,
        key_id: String::new(),
        switch_type: gamakay_protocol::SwitchType::OutemuDefault,
        mode: parsed_mode,
        rapid_trigger: req.cfg.rapid_trigger,
        actuation_mm: req.cfg.actuation_mm,
        release_mm: req.cfg.release_mm,
        rt_press_mm: req.cfg.rt_press_mm,
        rt_lift_mm: req.cfg.rt_lift_mm,
        bottom_deadzone_mm: req.cfg.bottom_deadzone_mm,
        top_deadzone_mm: req.cfg.top_deadzone_mm,
        dks_travel_mm: 0.0,
        dks_triggers: [0; 4],
        mt_time_ms: 0,
        snap_partner_slot: None,
    };
    if req.apply_all {
        let _ = ctx.cmd_tx.send(HardwareCommand::SetAllKeyMagnetism(config));
        (
            StatusCode::OK,
            Json(
                json!({"ok": true, "message": "Hall-Effect Einstellungen auf alle 82 Tasten angewendet."}),
            ),
        )
    } else {
        let _ = ctx
            .cmd_tx
            .send(HardwareCommand::SetSingleKeyMagnetism(config));
        (
            StatusCode::OK,
            Json(
                json!({"ok": true, "message": format!("Hall-Effect Einstellungen auf Taste Slot {} angewendet.", slot)}),
            ),
        )
    }
}

pub(super) async fn handle_bind_key(
    State(ctx): State<ApiContext>,
    Json(req): Json<BindKeyRequest>,
) -> impl IntoResponse {
    let assignment = if req.kind == "ha_trigger" {
        KeyAssignment::SmartHomeTrigger {
            action_id: req.code.clamp(1, 32),
        }
    } else {
        KeyAssignment::StandardKey {
            modifiers: 0,
            key: req.code,
            key2: 0,
        }
    };
    let _ = ctx.cmd_tx.send(HardwareCommand::BindKeyAction {
        profile: req.profile,
        fn_layer: req.fn_layer,
        matrix_slot: req.matrix_slot,
        assignment,
    });
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "message": format!("Taste auf Slot {} erfolgreich belegt.", req.matrix_slot)
        })),
    )
}

pub(super) async fn handle_firmware_inspect(Json(req): Json<FirmwareInspectRequest>) -> impl IntoResponse {
    let Ok(bytes) = std::fs::read(&req.path) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": format!("Datei nicht gefunden: {}", req.path)})),
        );
    };
    let Ok((fmt, raw)) = ry_firmware_tools::load_any_firmware_bytes(&bytes) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Firmware Container konnte nicht geladen werden"})),
        );
    };
    let Ok(rep) = ry_firmware_tools::inspect_firmware(fmt, &raw) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"error": "Firmware-Analyse fehlgeschlagen"})),
        );
    };
    (
        StatusCode::OK,
        Json(json!({
            "sourceFormat": format!("{:?}", rep.source_format),
            "rawSizeBytes": rep.raw_size_bytes,
            "appPartitionBytes": rep.app_partition_bytes,
            "appMagicTag": rep.safety.app_magic_tag.clone(),
            "appMagicValid": rep.safety.app_magic_valid,
            "appVectorsValid": rep.safety.app_vectors_valid,
            "bootloaderUsb": rep.bootloader_usb_vid_pid.unwrap_or_default(),
            "appUsb": rep.app_usb_vid_pid.unwrap_or_default(),
            "appBcd": rep.app_usb_bcd_version.unwrap_or_default(),
            "safetyPass": rep.safety.bootloader_safe_extractable,
        })),
    )
}
