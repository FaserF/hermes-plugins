//! Configuration model for `gamakay-daemon` (Lighting engines, Named Pipe IPC, REST API & Home Assistant MQTT).

use std::fs;
use std::path::Path;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

/// Active owner of real-time per-key RGB on the TK75 HE V2.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LightingOwnerMode {
    /// Listen to Windows 11 Dynamic Lighting (`HID LampArray` via `\\.\pipe\GamakeyLampArray`),
    /// falling back to `WinAccent` or `Hardware` when Windows releases autonomous control.
    #[default]
    Win11LampArray,
    /// Driverless Windows 11 system accent color wave (`UISettings`).
    WinAccent,
    /// Driverless GPU Desktop Duplication (`DXGI`) Ambilight mapped to ISO-DE key coordinates.
    ScreenAmbilight,
    /// Driverless system audio (`WASAPI` Loopback) real-time spectrum visualizer.
    AudioRhythm,
    /// Leave onboard hardware RGB effect (`0x07`) untouched except for Home Assistant alert overlays.
    Hardware,
}

impl LightingOwnerMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Win11LampArray => "win11_lamparray",
            Self::WinAccent => "win_accent",
            Self::ScreenAmbilight => "screen_ambilight",
            Self::AudioRhythm => "audio_rhythm",
            Self::Hardware => "hardware",
        }
    }

    pub fn from_name(s: &str) -> Option<Self> {
        match s
            .trim()
            .to_ascii_lowercase()
            .replace(['-', ' '], "_")
            .as_str()
        {
            "win11_lamparray"
            | "win11_lamp_array"
            | "win11_dynamic_lighting"
            | "lamparray"
            | "dynamic_lighting" => Some(Self::Win11LampArray),
            "win_accent" | "windows_accent" | "accent" => Some(Self::WinAccent),
            "screen_ambilight" | "ambilight" | "screen_mirror" => Some(Self::ScreenAmbilight),
            "audio_rhythm" | "audio" | "music" => Some(Self::AudioRhythm),
            "hardware" | "onboard" | "firmware" | "firmware_autonomous" => Some(Self::Hardware),
            _ => None,
        }
    }
}

/// Home Assistant MQTT Auto-Discovery configuration.
///
/// Follows local DNS policy (defaults to `homeassistant.local`, never raw IP addresses).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MqttConfig {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<String>,
    pub client_id: String,
    pub discovery_prefix: String,
    pub base_topic: String,
    pub configuration_url: Option<String>,
}

impl Default for MqttConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            host: String::from("homeassistant.local"),
            port: 1883,
            username: None,
            password: None,
            client_id: String::from("gamakay-tk75hev2-gaming-pc"),
            discovery_prefix: String::from("homeassistant"),
            base_topic: String::from("gamakay/tk75hev2_iso"),
            configuration_url: None,
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_serial_port() -> String {
    if let Ok(ports) = serialport::available_ports()
        && let Some(p) = ports.first()
    {
        return p.port_name.clone();
    }
    String::from("COM3")
}

fn default_baud() -> u32 {
    500000
}

fn default_76() -> usize {
    76
}

fn default_20() -> usize {
    20
}

fn default_36() -> usize {
    36
}

fn default_0() -> usize {
    0
}

fn default_grb() -> String {
    String::from("RGB")
}

fn default_ambi_name() -> String {
    String::from("Monitor Ambilight")
}

fn default_ambi_mfg() -> String {
    String::from("Adalight / WS2812B")
}

fn default_3636() -> u16 {
    3636
}

fn default_gamma() -> f32 {
    2.2
}

fn default_50() -> u8 {
    50
}

fn default_5() -> u64 {
    5
}

fn get_system_hostname() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "Host".to_string())
}

fn default_pc_device_id() -> String {
    let host = get_system_hostname()
        .to_lowercase()
        .replace(['-', ' '], "_");
    format!("pc_{host}")
}

fn default_pc_name() -> String {
    let host = get_system_hostname();
    format!("{host} Windows PC")
}

fn default_pc_manufacturer() -> String {
    crate::windows_pc::detect_system_manufacturer()
}

fn default_pc_model() -> String {
    crate::windows_pc::detect_system_model()
}

fn default_pc_mac() -> String {
    crate::windows_pc::detect_primary_mac_address().unwrap_or_default()
}

/// Configuration for Ambilight & serial LED strip.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AmbilightConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_serial_port")]
    pub serial_port: String,
    #[serde(default = "default_baud")]
    pub baud_rate: u32,
    #[serde(default = "default_76")]
    pub led_count: usize,
    #[serde(default = "default_20")]
    pub left_count: usize,
    #[serde(default = "default_36")]
    pub top_count: usize,
    #[serde(default = "default_20")]
    pub right_count: usize,
    #[serde(default = "default_0")]
    pub bottom_count: usize,
    #[serde(default = "default_grb")]
    pub color_order: String,
    #[serde(default = "default_ambi_name")]
    pub name: String,
    #[serde(default = "default_ambi_mfg")]
    pub manufacturer: String,
    #[serde(default = "default_3636")]
    pub prismatik_port: u16,
    #[serde(default = "default_true")]
    pub desk_glow: bool,
    #[serde(default = "default_gamma")]
    pub gamma: f32,
    #[serde(default = "default_50")]
    pub smoothness: u8,
    #[serde(default)]
    pub black_bar_removal: bool,
    #[serde(default = "default_standby_mode")]
    pub standby_mode: String,
    #[serde(default = "default_standby_color")]
    pub standby_color: String,
    #[serde(default = "default_standby_brightness")]
    pub standby_brightness: u8,
    #[serde(default = "default_standby_timeout")]
    pub standby_timeout_sec: u8,
    #[serde(default = "default_true")]
    pub standby_time_adaptive: bool,
    #[serde(default)]
    pub daylight_auto_schedule: bool,
    #[serde(default = "default_boot_mode")]
    pub boot_mode: String,
    #[serde(default)]
    pub reverse_order: bool,
    #[serde(default = "default_over_brighten")]
    pub over_brighten: u8,
    #[serde(default = "default_luminosity_threshold")]
    pub luminosity_threshold: u8,
}

fn default_boot_mode() -> String {
    "off".to_string()
}

fn default_over_brighten() -> u8 {
    17
}

fn default_luminosity_threshold() -> u8 {
    2
}

fn default_standby_mode() -> String {
    "static_color".to_string()
}

fn default_standby_color() -> String {
    "#FFE0B2".to_string()
}

fn default_standby_brightness() -> u8 {
    80
}

fn default_standby_timeout() -> u8 {
    10
}

impl Default for AmbilightConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            serial_port: default_serial_port(),
            baud_rate: default_baud(),
            led_count: default_76(),
            left_count: default_20(),
            top_count: default_36(),
            right_count: default_20(),
            bottom_count: default_0(),
            color_order: default_grb(),
            name: default_ambi_name(),
            manufacturer: default_ambi_mfg(),
            prismatik_port: default_3636(),
            desk_glow: true,
            gamma: default_gamma(),
            smoothness: default_50(),
            black_bar_removal: false,
            standby_mode: default_standby_mode(),
            standby_color: default_standby_color(),
            standby_brightness: default_standby_brightness(),
            standby_timeout_sec: default_standby_timeout(),
            standby_time_adaptive: true,
            daylight_auto_schedule: false,
            boot_mode: default_boot_mode(),
            reverse_order: false,
            over_brighten: default_over_brighten(),
            luminosity_threshold: default_luminosity_threshold(),
        }
    }
}

/// Configuration for Windows Host Companion & System Metrics.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowsPcConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_pc_device_id")]
    pub device_id: String,
    #[serde(default = "default_pc_name")]
    pub name: String,
    #[serde(default = "default_pc_manufacturer")]
    pub manufacturer: String,
    #[serde(default = "default_pc_model")]
    pub model: String,
    #[serde(default = "default_pc_mac")]
    pub mac_address: String,
    #[serde(default = "default_true")]
    pub link_peripherals: bool,
    #[serde(default = "default_5")]
    pub metrics_interval_sec: u64,
}

impl Default for WindowsPcConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            device_id: default_pc_device_id(),
            name: default_pc_name(),
            manufacturer: default_pc_manufacturer(),
            model: default_pc_model(),
            mac_address: default_pc_mac(),
            link_peripherals: true,
            metrics_interval_sec: 5,
        }
    }
}

/// Top-level `omnidesk-daemon` configuration (`omnidesk.toml` / `daemon.toml`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DaemonConfig {
    pub lighting_mode: LightingOwnerMode,
    /// Fallback lighting mode used when `lighting_mode == Win11LampArray` and Windows sets `autonomous = true`.
    pub fallback_mode: LightingOwnerMode,
    /// Named Pipe endpoint written by `drivers/win11-lamparray-umdf`.
    pub lamp_array_pipe: String,
    /// Target RAM RGB streaming rate (`15..=120` FPS, default `60`).
    pub target_fps: u32,
    /// Local HTTP REST & WebSocket bind address.
    pub http_bind: String,
    /// Optional Bearer API token to secure HTTP and WebSocket endpoints.
    /// If None, local loopback (127.0.0.1) access is permitted without authentication.
    pub api_token: Option<String>,
    /// Sync host RTC clock (`Opcode 0x28`) interval in seconds (`0` = disabled).
    pub clock_sync_interval_sec: u64,
    /// TFT screen card & image display orientation (`normal`, `rotate90`, `rotate180`, `rotate270`, `transpose`).
    #[serde(default = "default_screen_orientation")]
    pub screen_orientation: String,
    /// Automatically turn off Keyboard, PC Case & Ambilight LEDs after N minutes of user inactivity (`0` = disabled).
    #[serde(default = "default_idle_off_minutes")]
    pub idle_off_minutes: u32,
    pub mqtt: MqttConfig,
    #[serde(default)]
    pub ambilight: AmbilightConfig,
    #[serde(default)]
    pub windows_pc: WindowsPcConfig,
}

impl Default for DaemonConfig {
    fn default() -> Self {
        Self {
            lighting_mode: LightingOwnerMode::Win11LampArray,
            fallback_mode: LightingOwnerMode::WinAccent,
            lamp_array_pipe: String::from(r"\\.\pipe\GamakeyLampArray"),
            target_fps: 60,
            http_bind: String::from("127.0.0.1:17890"),
            api_token: None,
            clock_sync_interval_sec: 60,
            screen_orientation: default_screen_orientation(),
            idle_off_minutes: default_idle_off_minutes(),
            mqtt: MqttConfig::default(),
            ambilight: AmbilightConfig::default(),
            windows_pc: WindowsPcConfig::default(),
        }
    }
}

fn default_screen_orientation() -> String {
    "normal".into()
}

fn default_idle_off_minutes() -> u32 {
    15
}

impl DaemonConfig {
    pub fn load_or_default(path: Option<&Path>) -> Result<Self> {
        let Some(p) = path else {
            return Ok(Self::default());
        };
        if !p.exists() {
            return Ok(Self::default());
        }
        let text = fs::read_to_string(p)
            .with_context(|| format!("Failed to read daemon config {}", p.display()))?;
        let cfg: Self =
            toml::from_str(&text).with_context(|| format!("Invalid TOML in {}", p.display()))?;
        Ok(cfg)
    }

    pub fn to_pretty_toml(&self) -> Result<String> {
        Ok(toml::to_string_pretty(self)?)
    }
}
