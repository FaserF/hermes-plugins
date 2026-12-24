//! Real-Time 60 Hz RAM RGB Compositor, Windows 11 `LampArray` Named Pipe Server,
//! `UISettings` Accent Engine, `DXGI` Desktop Duplication Ambilight, and `WASAPI` Loopback Audio Visualizer.

use std::collections::BTreeMap;
use std::f32::consts::TAU;
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use gamakay_protocol::layout_tk75_iso::{
    CHASSIS_HEIGHT_UM, CHASSIS_WIDTH_UM, KeyKind, RGB_STREAM_SLOTS, TK75_ISO_KEYS,
    physical_led_keys,
};
use gamakay_protocol::{
    CoolerMasterRapidI, DeviceIdentity, DeviceRegistry, GamakayDevice, HaKeyEvent,
    HaOverlayEffect, HaZoneOverlay, HidChannel, HidTransport, LightSetting, MainLightEffect,
    PollingRate, Rgb, RtcTimestamp, ScreenCard, ScreenOrientation, ScreenSystemInfo,
    SideLightEffect, SideLightSetting,
};
use serde::Serialize;
use tokio::sync::{broadcast, mpsc};
use tracing::{debug, info, warn};
use windows::UI::ViewManagement::{UIColorType, UISettings};
use windows::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
use windows::Win32::Media::Audio::{
    AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, IAudioCaptureClient, IAudioClient,
    IMMDeviceEnumerator, MMDeviceEnumerator, eConsole, eRender,
};
use windows::Win32::Storage::FileSystem::{PIPE_ACCESS_INBOUND, ReadFile};
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
};
use windows::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_MESSAGE,
    PIPE_TYPE_MESSAGE, PIPE_UNLIMITED_INSTANCES, PIPE_WAIT,
};
use windows::core::HSTRING;

use crate::config::{DaemonConfig, LightingOwnerMode};

/// Total lamps exposed by `drivers/win11-lamparray-umdf` (`0..=81` = 82 ISO-DE keys, `82` = Side Lightbar).
pub const LAMP_COUNT: usize = 83;

/// IPC message opcodes received over `\\.\pipe\GamakeyLampArray` from the UMDF2 minidriver.
pub const IPC_MSG_AUTONOMOUS: u8 = 0x01;
pub const IPC_MSG_MULTI_UPDATE: u8 = 0x02;
pub const IPC_MSG_RANGE_UPDATE: u8 = 0x03;

/// Commands dispatched from MQTT / REST / WebSocket handlers to the hardware worker thread.
#[derive(Debug, Clone)]
pub enum HardwareCommand {
    SetProfile(u8),
    SetPollingRate(PollingRate),
    SetMainLight(LightSetting),
    SetSideLight(SideLightSetting),
    UploadScreenCard {
        card: ScreenCard,
        slot: u8,
        orientation: ScreenOrientation,
    },
    ResetScreenToClock,
    ClearRamFrame,
    SyncClock(RtcTimestamp),
    SetScreenPower(bool),
    SetSingleKeyMagnetism(gamakay_protocol::KeyMagnetismConfig),
    SetAllKeyMagnetism(gamakay_protocol::KeyMagnetismConfig),
    BindKeyAction {
        profile: u8,
        fn_layer: bool,
        matrix_slot: u8,
        assignment: gamakay_protocol::KeyAssignment,
    },
}

/// Real-time events broadcast from the daemon to MQTT & WebSocket subscribers.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum DaemonEvent {
    SmartHomeKey(HaKeyEvent),
    Telemetry {
        battery_pct: u8,
        online: bool,
        profile: u8,
        polling_hz: u16,
        lighting_owner: String,
    },
}

#[derive(Debug, Clone)]
struct ActiveOverlay {
    spec: HaZoneOverlay,
    created_at: Instant,
    expires_at: Option<Instant>,
}

/// Summary of any connected OmniDesk keyboard (GamaKay, Akko 5075, CM Storm Rapid-i).
#[derive(Debug, Clone, Serialize)]
pub struct ConnectedKeyboardInfo {
    pub id: String,
    pub model_name: String,
    pub vid: u16,
    pub pid: u16,
    pub dev_id: u32,
    pub firmware_version: String,
    pub connection_mode: String,
    pub online: bool,
    pub battery_pct: Option<u8>,
    pub has_rgb: bool,
    pub has_screen: bool,
    pub has_hall_effect: bool,
    pub has_side_led: bool,
    pub has_rotary_knob: bool,
    pub layout: &'static str,
}

/// Shared state across the Named Pipe listener, HTTP/MQTT servers, and 60 Hz USB compositor.
pub struct SharedLightingState {
    pub requested_mode: LightingOwnerMode,
    pub fallback_mode: LightingOwnerMode,
    /// `false` when Windows 11 Dynamic Lighting actively owns the LampArray (`LampArrayControl(0)`).
    pub win11_autonomous: bool,
    /// 82 key lamps (`0..82`) + 1 side-bar lamp (`82`).
    pub win11_lamps: [Rgb; LAMP_COUNT],
    /// Ordered physical key index `0..82` -> `matrix_slot`.
    pub lamp_to_slot: [u8; 82],
    active_overlays: BTreeMap<u8, ActiveOverlay>,
    pub last_identity: Option<DeviceIdentity>,
    pub active_profile: u8,
    pub polling_hz: u16,
    pub main_light: LightSetting,
    pub side_light: SideLightSetting,
    pub last_screen_message: String,
    pub tft_date_format: String,
    pub auto_live_tft_theme: Option<String>,
    pub auto_live_tft_orientation: ScreenOrientation,
    pub magnetism_configs: Vec<gamakay_protocol::KeyMagnetismConfig>,
    pub connected_keyboards: Vec<ConnectedKeyboardInfo>,
}

impl SharedLightingState {
    pub fn new(cfg: &DaemonConfig) -> Self {
        let mut lamp_to_slot = [0u8; 82];
        for (idx, k) in physical_led_keys().enumerate() {
            if idx < 82 {
                lamp_to_slot[idx] = k.matrix_slot;
            }
        }
        Self {
            requested_mode: cfg.lighting_mode,
            fallback_mode: cfg.fallback_mode,
            win11_autonomous: true,
            win11_lamps: [Rgb::BLACK; LAMP_COUNT],
            lamp_to_slot,
            active_overlays: BTreeMap::new(),
            last_identity: None,
            active_profile: 0,
            polling_hz: 8000,
            main_light: LightSetting::default(),
            side_light: SideLightSetting::default(),
            last_screen_message: String::new(),
            tft_date_format: String::from("DD.MM.YY"),
            auto_live_tft_theme: Some("pc".to_string()),
            auto_live_tft_orientation: ScreenOrientation::Normal,
            magnetism_configs: Vec::new(),
            connected_keyboards: Vec::new(),
        }
    }

    /// Resolve which lighting engine effectively owns the base RGB frame right now.
    pub fn effective_owner(&self) -> LightingOwnerMode {
        if self.requested_mode == LightingOwnerMode::Win11LampArray {
            if !self.win11_autonomous {
                LightingOwnerMode::Win11LampArray
            } else {
                self.fallback_mode
            }
        } else {
            self.requested_mode
        }
    }

    pub fn upsert_overlay(&mut self, overlay: HaZoneOverlay) {
        if overlay.effect == HaOverlayEffect::Clear {
            self.active_overlays.remove(&overlay.overlay_id);
            return;
        }
        let now = Instant::now();
        let expires_at =
            (overlay.ttl_sec > 0).then(|| now + Duration::from_secs(u64::from(overlay.ttl_sec)));
        self.active_overlays.insert(
            overlay.overlay_id,
            ActiveOverlay {
                spec: overlay,
                created_at: now,
                expires_at,
            },
        );
    }

    pub fn has_active_overlays(&mut self) -> bool {
        let now = Instant::now();
        self.active_overlays
            .retain(|_, ov| ov.expires_at.is_none_or(|exp| now < exp));
        !self.active_overlays.is_empty()
    }

    /// Composite active Home Assistant zone alert overlays onto `frame` at timestamp `now`.
    pub fn composite_overlays(&mut self, frame: &mut [Rgb; RGB_STREAM_SLOTS], now: Instant) {
        self.active_overlays
            .retain(|_, ov| ov.expires_at.is_none_or(|exp| now < exp));

        for ov in self.active_overlays.values() {
            let elapsed = now.duration_since(ov.created_at).as_secs_f32();
            let alpha: f32 = match ov.spec.effect {
                HaOverlayEffect::Solid => 1.0,
                HaOverlayEffect::Blink => {
                    if ((elapsed * 3.0) as u32).is_multiple_of(2) {
                        1.0
                    } else {
                        0.08
                    }
                }
                HaOverlayEffect::Pulse => (elapsed * TAU * 1.2).sin() * 0.45 + 0.55,
                HaOverlayEffect::Clear => 0.0,
            };

            for (slot, px) in frame.iter_mut().enumerate().take(RGB_STREAM_SLOTS) {
                if (ov.spec.slot_mask & (1u128 << slot)) != 0 {
                    let bg = *px;
                    let fg = ov.spec.color;
                    *px = Rgb::new(
                        ((fg.r as f32) * alpha + (bg.r as f32) * (1.0 - alpha)).round() as u8,
                        ((fg.g as f32) * alpha + (bg.g as f32) * (1.0 - alpha)).round() as u8,
                        ((fg.b as f32) * alpha + (bg.b as f32) * (1.0 - alpha)).round() as u8,
                    );
                }
            }
        }
    }
}

/// Read the current Windows 11 system accent color via WinRT `UISettings`.
pub fn read_windows_accent_color() -> Rgb {
    if let Ok(ui) = UISettings::new()
        && let Ok(c) = ui.GetColorValue(UIColorType::Accent)
    {
        return Rgb::new(c.R, c.G, c.B);
    }
    Rgb::new(0, 170, 255)
}

/// Parse a binary IPC message emitted by `drivers/win11-lamparray-umdf` and update `SharedLightingState`.
pub fn apply_lamp_array_ipc_packet(state: &mut SharedLightingState, msg: &[u8]) {
    if msg.is_empty() {
        return;
    }
    match msg[0] {
        IPC_MSG_AUTONOMOUS if msg.len() >= 2 => {
            let autonomous = msg[1] != 0;
            if state.win11_autonomous != autonomous {
                info!(
                    autonomous,
                    "Windows 11 Dynamic Lighting autonomous mode changed"
                );
                state.win11_autonomous = autonomous;
            }
        }
        IPC_MSG_MULTI_UPDATE if msg.len() >= 2 => {
            let count = usize::from(msg[1]);
            let mut off = 2usize;
            for _ in 0..count {
                if off + 6 > msg.len() {
                    break;
                }
                let lamp_id = usize::from(u16::from_le_bytes([msg[off], msg[off + 1]]));
                let r = msg[off + 2];
                let g = msg[off + 3];
                let b = msg[off + 4];
                let intensity = msg[off + 5];
                if lamp_id < LAMP_COUNT {
                    state.win11_lamps[lamp_id] = Rgb::new(r, g, b).scale(intensity);
                }
                off += 6;
            }
        }
        IPC_MSG_RANGE_UPDATE if msg.len() >= 9 => {
            let start_id = usize::from(u16::from_le_bytes([msg[1], msg[2]]));
            let end_id = usize::from(u16::from_le_bytes([msg[3], msg[4]])).min(LAMP_COUNT - 1);
            let color = Rgb::new(msg[5], msg[6], msg[7]).scale(msg[8]);
            if start_id <= end_id {
                for slot in &mut state.win11_lamps[start_id..=end_id] {
                    *slot = color;
                }
            }
        }
        _ => {
            debug!(
                opcode = msg[0],
                len = msg.len(),
                "Unknown LampArray IPC packet"
            );
        }
    }
}

/// Spawn the Windows Named Pipe server (`\\.\pipe\GamakeyLampArray`) on a dedicated background OS thread.
pub fn spawn_lamp_array_pipe_server(pipe_name: String, state: Arc<RwLock<SharedLightingState>>) {
    thread::Builder::new()
        .name("lamparray-pipe".into())
        .spawn(move || {
            let wide_name = HSTRING::from(&pipe_name);
            info!(pipe = %pipe_name, "Listening for Windows 11 Dynamic Lighting UMDF2 bridge");

            loop {
                let handle = unsafe {
                    CreateNamedPipeW(
                        &wide_name,
                        PIPE_ACCESS_INBOUND,
                        PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT,
                        PIPE_UNLIMITED_INSTANCES,
                        0,
                        4096,
                        0,
                        None,
                    )
                };

                if handle == INVALID_HANDLE_VALUE {
                    let err = unsafe { windows::Win32::Foundation::GetLastError() };
                    warn!(error_code = ?err, "CreateNamedPipeW returned INVALID_HANDLE_VALUE; retrying in 2s");
                    thread::sleep(Duration::from_secs(2));
                    continue;
                }

                let connected = unsafe { ConnectNamedPipe(handle, None) }.is_ok();
                if connected {
                    info!("UMDF2 Virtual LampArray driver connected to Named Pipe");
                    let mut buf = [0u8; 2048];
                    loop {
                        let mut bytes_read = 0u32;
                        let ok = unsafe {
                            ReadFile(handle, Some(&mut buf), Some(&mut bytes_read), None)
                        }
                        .is_ok();
                        if !ok || bytes_read == 0 {
                            break;
                        }
                        if let Ok(mut guard) = state.write() {
                            apply_lamp_array_ipc_packet(&mut guard, &buf[..bytes_read as usize]);
                        }
                    }
                    info!("UMDF2 Virtual LampArray driver disconnected");
                }

                unsafe {
                    let _ = DisconnectNamedPipe(handle);
                    let _ = CloseHandle(handle);
                }
            }
        })
        .expect("Failed to spawn LampArray Named Pipe thread");
}

mod audio;
mod discovery;
mod usb_commands;
mod usb_worker;

pub(crate) use audio::WasapiAudioVisualizer;
pub use discovery::spawn_peripheral_discovery_worker;
pub use usb_worker::spawn_usb_hardware_worker;

pub fn now_rtc_timestamp() -> RtcTimestamp {
    RtcTimestamp::now_local()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ipc_multi_and_range_updates() {
        let cfg = DaemonConfig::default();
        let mut st = SharedLightingState::new(&cfg);
        assert!(st.win11_autonomous);

        // Take ownership
        apply_lamp_array_ipc_packet(&mut st, &[IPC_MSG_AUTONOMOUS, 0]);
        assert!(!st.win11_autonomous);
        assert_eq!(st.effective_owner(), LightingOwnerMode::Win11LampArray);

        // Range update lamps 0..=4 to cyan at 100% intensity
        apply_lamp_array_ipc_packet(
            &mut st,
            &[IPC_MSG_RANGE_UPDATE, 0, 0, 4, 0, 0, 200, 255, 255],
        );
        assert_eq!(st.win11_lamps[0], Rgb::new(0, 200, 255));
        assert_eq!(st.win11_lamps[4], Rgb::new(0, 200, 255));
        assert_eq!(st.win11_lamps[5], Rgb::BLACK);

        // Multi update lamp 82 (side lightbar)
        apply_lamp_array_ipc_packet(&mut st, &[IPC_MSG_MULTI_UPDATE, 1, 82, 0, 255, 50, 0, 255]);
        assert_eq!(st.win11_lamps[82], Rgb::new(255, 50, 0));
    }
}
