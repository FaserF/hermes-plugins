use gamakay_protocol::{LightSetting, SideLightSetting};
use serde::{Deserialize, Serialize};

use crate::config::LightingOwnerMode;

#[derive(Debug, Serialize)]
pub struct StatusResponse {
    pub lighting_owner: String,
    pub requested_mode: LightingOwnerMode,
    pub win11_autonomous: bool,
    pub active_profile: u8,
    pub profile: u8,
    pub polling_hz: u16,
    pub battery_pct: u8,
    pub online: bool,
    pub model_name: String,
    pub dev_id: u32,
    pub usb_version: Option<String>,
    pub last_screen_message: String,
    pub main_light: LightSetting,
    pub side_light: SideLightSetting,
    pub he_step_mm: f32,
    pub keyboards: Vec<crate::lighting_bridge::ConnectedKeyboardInfo>,
}

#[derive(Debug, Deserialize)]
pub struct HardwareLightRequest {
    pub on: Option<bool>,
    pub color: Option<serde_json::Value>,
    pub brightness: Option<u8>, // 0..=255 HA scale or 0..=4 native
    pub speed: Option<u8>,
    pub effect: Option<String>,
    pub dazzle: Option<bool>,
    pub rainbow: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct SetSourceRequest {
    pub mode: String,
}

#[derive(Debug, Deserialize)]
pub struct OverlayRequest {
    pub overlay_id: Option<u8>,
    pub effect: String,
    pub color: String,
    pub ttl_sec: Option<u8>,
    /// Key IDs (`["Escape", "F1", "F2"]`) or raw slots; defaults to `["Escape", "F1", "F2", "F3", "F4"]`.
    pub keys: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub struct ProfileRequest {
    pub profile: u8, // 1..=4
}

#[derive(Debug, Deserialize)]
pub struct PollingRequest {
    pub hz: u16,
}

#[derive(Debug, Deserialize)]
pub struct ScreenCardRequest {
    pub title: String,
    pub value: String,
    #[serde(default, alias = "subtext")]
    pub subtitle: String,
    #[serde(default = "default_footer")]
    pub footer: String,
    #[serde(default = "default_accent")]
    pub accent: String,
    /// Optional SPI Flash slot `0..=4` (written when specified).
    #[serde(alias = "slot")]
    pub upload_slot: Option<u8>,
    #[serde(default = "default_confirm_flash")]
    pub confirm_flash_write: bool,
    #[serde(default)]
    pub orientation: Option<String>,
}

fn default_confirm_flash() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct GetHeConfigRequest {
    pub slot: Option<u8>,
}

#[derive(Debug, Deserialize)]
pub struct KeyHeSettingsDto {
    #[serde(alias = "matrixSlot")]
    pub matrix_slot: Option<usize>,
    #[serde(default)]
    pub mode: String,
    #[serde(default, alias = "rapidTrigger")]
    pub rapid_trigger: bool,
    #[serde(default = "default_two_point_zero", alias = "actuationMm")]
    pub actuation_mm: f32,
    #[serde(default = "default_two_point_zero", alias = "releaseMm")]
    pub release_mm: f32,
    #[serde(default = "default_zero_point_three", alias = "rtPressMm")]
    pub rt_press_mm: f32,
    #[serde(default = "default_zero_point_three", alias = "rtLiftMm")]
    pub rt_lift_mm: f32,
    #[serde(default, alias = "topDeadzoneMm")]
    pub top_deadzone_mm: f32,
    #[serde(default = "default_zero_point_three", alias = "bottomDeadzoneMm")]
    pub bottom_deadzone_mm: f32,
}

fn default_two_point_zero() -> f32 {
    2.0
}

fn default_zero_point_three() -> f32 {
    0.3
}

#[derive(Debug, Deserialize)]
pub struct SetHeConfigRequest {
    pub cfg: KeyHeSettingsDto,
    #[serde(default, alias = "applyAll")]
    pub apply_all: bool,
}

#[derive(Debug, Deserialize)]
pub struct BindKeyRequest {
    #[serde(default = "default_profile_one")]
    pub profile: u8,
    #[serde(default, alias = "fnLayer")]
    pub fn_layer: bool,
    #[serde(alias = "matrixSlot")]
    pub matrix_slot: u8,
    pub kind: String, // "hid" or "ha_trigger"
    pub code: u8,
}

fn default_profile_one() -> u8 {
    1
}

#[derive(Debug, Deserialize)]
pub struct DateFormatRequest {
    pub format: String,
}

#[derive(Debug, Deserialize)]
pub struct AmbilightModeRequest {
    pub mode: String,
}

#[derive(Debug, Deserialize)]
pub struct AmbilightTuningRequest {
    pub gamma: Option<f32>,
    pub smoothness: Option<u8>,
    pub black_bar_removal: Option<bool>,
    pub reverse_order: Option<bool>,
    pub over_brighten: Option<u8>,
    pub luminosity_threshold: Option<u8>,
}

#[derive(Debug, Deserialize)]
pub struct PcActionRequest {
    pub action: String,
}

#[derive(Debug, Deserialize)]
pub struct FirmwareInspectRequest {
    pub path: String,
}

fn default_footer() -> String {
    String::from("homeassistant.local")
}

fn default_accent() -> String {
    String::from("#00BEFF")
}

#[derive(Debug, Deserialize)]
pub struct TriggerHaKeyRequest {
    pub action_id: u8,
    #[serde(default)]
    pub long_press: bool,
}

#[derive(Debug, Deserialize)]
pub struct LiveCardRequest {
    pub theme: Option<String>,
    pub orientation: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PowerToggleRequest {
    #[serde(alias = "desk_glow", alias = "on", alias = "state")]
    pub power: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct AmbilightNotifyRequest {
    pub r: Option<u8>,
    pub g: Option<u8>,
    pub b: Option<u8>,
    pub duration_ms: Option<u64>,
    pub top_only: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct CaseLightRequest {
    pub power: Option<bool>,
    pub r: Option<u8>,
    pub g: Option<u8>,
    pub b: Option<u8>,
}
