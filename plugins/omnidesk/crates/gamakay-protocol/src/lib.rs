//! Clean-room Rust HID driver and protocol implementation for GamaKay `RY5088` (`AT32F405`)
//! Hall-Effect keyboards, supporting all GamaKay models with hardware verification on **TK75 HE V2 (ISO-DE)**.

pub mod commands;
pub mod coolermaster;
pub mod devices;
pub mod layout_tk75_iso;
pub mod transport;

pub use commands::GamakayDevice;
pub use coolermaster::{
    COOLERMASTER_VID, CoolerMasterRapidI, RAPID_I_PID, RapidIIdentity, RapidIVendorProbe,
};
pub use commands::ha_open::{
    HaCapabilities, HaKeyEvent, HaKeyEventType, HaOverlayEffect, HaScreenWidget, HaTelemetry,
    HaZoneOverlay,
};
pub use commands::keymap_macro::{
    KeyAssignment, KeyboardOptions, MacroDefinition, MacroStep, OsMode, PollingRate, SleepTimers,
};
pub use commands::lighting::{
    LightSetting, MainLightEffect, Rgb, SideLightEffect, SideLightSetting,
};
pub use commands::magnetism::{
    KeyMagnetismConfig, KeyMagnetismMode, LiveKeySample, SwitchType, travel_multiplier,
};
pub use commands::screen::{RtcTimestamp, ScreenCard, ScreenOrientation, ScreenSystemInfo};
pub use devices::{DeviceCapabilities, DeviceRegistry, GamakayModel};
pub use layout_tk75_iso::{
    DEFAULT_FN_MAC_MATRIX, DEFAULT_FN_MATRIX, DEFAULT_MATRIX, KeyGeometry, KeyKind, TK75_ISO_KEYS,
    find_key_by_id, find_key_by_slot,
};
pub use transport::{
    BOOTLOADER_PID, ChecksumKind, ConnectionMode, DONGLE_VID_PIDS, DeviceIdentity, GAMAKAY_VID,
    HidChannel, HidInterfaceSummary, HidTransport, MockTransport, ProtocolError, TK75_HE_V2_PID,
};
