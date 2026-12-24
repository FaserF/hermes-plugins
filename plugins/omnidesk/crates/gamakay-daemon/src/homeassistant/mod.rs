//! Home Assistant Bidirectional Bridge: MQTT Auto-Discovery (`rumqttc`) + Local HTTP REST & WebSocket API (`axum`).

mod http_ambilight;
mod http_keyboard;
mod http_lighting;
mod http_logitech;
mod http_router;
mod http_screen;
mod http_system;
mod mqtt_bridge;
mod mqtt_commands;
mod mqtt_commands_screen;
mod mqtt_commands_system;
mod mqtt_discovery;
mod mqtt_discovery_keyboard;
mod mqtt_discovery_system;
mod mqtt_state;
mod mqtt_telemetry;
mod types;

use std::sync::{Arc, RwLock};

use tokio::sync::{broadcast, mpsc};

use crate::lighting_bridge::{DaemonEvent, HardwareCommand, SharedLightingState};

pub use http_router::build_http_router;
pub use http_screen::{build_live_card, spawn_live_tft_worker};
pub use mqtt_bridge::spawn_mqtt_bridge;
pub use types::{
    AmbilightModeRequest, AmbilightNotifyRequest, AmbilightTuningRequest, BindKeyRequest,
    CaseLightRequest, DateFormatRequest, FirmwareInspectRequest, GetHeConfigRequest,
    HardwareLightRequest, KeyHeSettingsDto, LiveCardRequest, OverlayRequest, PcActionRequest,
    PollingRequest, PowerToggleRequest, ProfileRequest, ScreenCardRequest, SetHeConfigRequest,
    SetSourceRequest, StatusResponse, TriggerHaKeyRequest,
};

#[derive(Clone)]
pub struct ApiContext {
    pub state: Arc<RwLock<SharedLightingState>>,
    pub cmd_tx: mpsc::UnboundedSender<HardwareCommand>,
    pub event_tx: broadcast::Sender<DaemonEvent>,
    pub api_token: Option<String>,
    pub ambilight_state: Arc<RwLock<crate::ambilight::AmbilightRuntimeState>>,
    pub cfg: Arc<RwLock<crate::config::DaemonConfig>>,
    pub config_path: Option<std::path::PathBuf>,
    pub logitech: crate::logitech::SharedLogitechController,
}
