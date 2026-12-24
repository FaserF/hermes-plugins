//! USB & 2.4 GHz HID Feature Report framing, checksums, and device discovery for `RY5088`.

use std::collections::VecDeque;
use std::thread;
use std::time::Duration;

use hidapi::{DeviceInfo, HidApi, HidDevice};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tracing::{debug, trace};

/// Yichip / RongYuan USB Vendor ID used by GamaKay RY5088 devices.
pub const GAMAKAY_VID: u16 = 0x3151;

/// GamaKay TK75 HE V2 / Tri-Mode 8K RY5088 USB Product ID.
pub const TK75_HE_V2_PID: u16 = 0x5030;

/// USB Bootloader Product ID (`Usage Page 0xFF01, Usage 0x0001`).
pub const BOOTLOADER_PID: u16 = 0x502A;

/// Vendor-defined HID Usage Page for configuration and events.
pub const VENDOR_USAGE_PAGE: u16 = 0xFFFF;

/// Feature-report configuration Usage (`MI_02`).
pub const CONFIG_USAGE: u16 = 0x0002;

/// Input-report asynchronous vendor event Usage (`MI_01`).
pub const EVENT_USAGE: u16 = 0x0001;

/// Known RongYuan 2.4 GHz wireless receiver `(VID, PID)` pairs from GAMAKAY Driver v4 (`YP`) & Akko 5075.
pub const DONGLE_VID_PIDS: &[(u16, u16)] = &[
    (0x3151, 0x4011), // Akko 5075 2.4G Wireless Receiver
    (0x3151, 0x5007),
    (0x3151, 0x5020),
    (0x3151, 0x5038),
    (0x3151, 0x503F),
    (0x3151, 0x5040),
    (0x3151, 0x504B),
    (0x347A, 0xA302),
    (0x374A, 0xA322),
];

/// Supported RY5088 / Akko keyboard wired `PID`s on `VID 0x3151`.
pub const KEYBOARD_PIDS: &[u16] = &[
    0x5030, // GamaKay TK75 HE V2
    0x502C, // GamaKay TK75 HE
    0x502D, // GamaKay TK75 V7
    0x502E, // GamaKay LK75
    0x502F, // GamaKay NS68
    0x5033, // GamaKay TK75 TMR
    0x5041, // GamaKay NS75
    0x4015, // Akko 5075 Wired
    0x5002, // Akko 5075B Wired
];

#[derive(Debug, Error)]
pub enum ProtocolError {
    #[error("HID API error: {0}")]
    Hid(#[from] hidapi::HidError),

    #[error("No compatible GamaKay RY5088 keyboard or 2.4 GHz receiver found")]
    DeviceNotFound,

    #[error("2.4 GHz receiver found, but keyboard is offline or asleep")]
    WirelessOffline,

    #[error("Unexpected response opcode: expected 0x{expected:02X}, got 0x{actual:02X}")]
    OpcodeMismatch { expected: u8, actual: u8 },

    #[error("Invalid parameter: {0}")]
    InvalidParameter(String),

    #[error("Image or screen encoding error: {0}")]
    ScreenError(String),

    #[error("Device refused operation or timed out: {0}")]
    DeviceRefused(String),
}

pub type Result<T> = std::result::Result<T, ProtocolError>;

/// Checksum calculation mode for 64-byte RY5088 Feature Reports.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ChecksumKind {
    /// `pkt[7] = 0xFF - (sum(pkt[0..7]) & 0xFF)` (used for almost all opcodes).
    Bit7,
    /// `pkt[8] = 0xFF - (sum(pkt[0..8]) & 0xFF)` (used ONLY for `0x07` and `0x08` LED settings).
    Bit8,
    /// Raw payload without checksum mutation (used for bootloader data chunks).
    None,
}

/// Active transport link to the keyboard.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionMode {
    Usb,
    Dongle24G,
    BluetoothLe,
    Mock,
}

/// Summary of a discovered HID interface for diagnostics and multi-keyboard detection.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HidInterfaceSummary {
    pub vid: u16,
    pub pid: u16,
    pub release_number: u16,
    pub usage_page: u16,
    pub usage: u16,
    pub interface_number: i32,
    pub manufacturer: Option<String>,
    pub product: Option<String>,
    pub path: String,
}

/// Complete firmware and hardware identity read from the keyboard.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceIdentity {
    pub vid: u16,
    pub pid: u16,
    pub dev_id: u32,
    pub model_name: String,
    pub usb_version: u16,
    pub rf_version: Option<u16>,
    pub mled_version: Option<u16>,
    pub oled_version: Option<u16>,
    pub flash_version: Option<u16>,
    pub supports_light_sync: bool,
    pub connection_mode: ConnectionMode,
    pub battery_pct: u8,
    pub is_online: bool,
    pub product_string: Option<String>,
    pub interface_path: String,
}

/// Apply the RY5088 checksum in-place to a 64-byte packet buffer.
pub fn apply_checksum(pkt: &mut [u8; 64], checksum: ChecksumKind) {
    match checksum {
        ChecksumKind::Bit7 => {
            let sum: u32 = pkt[0..7].iter().map(|&b| u32::from(b)).sum();
            pkt[7] = 0xFFu8.wrapping_sub((sum & 0xFF) as u8);
        }
        ChecksumKind::Bit8 => {
            let sum: u32 = pkt[0..8].iter().map(|&b| u32::from(b)).sum();
            pkt[8] = 0xFFu8.wrapping_sub((sum & 0xFF) as u8);
        }
        ChecksumKind::None => {}
    }
}

/// Verify whether a 64-byte packet satisfies the given RY5088 checksum mode.
pub fn verify_checksum(pkt: &[u8; 64], checksum: ChecksumKind) -> bool {
    match checksum {
        ChecksumKind::Bit7 => {
            let sum: u32 = pkt[0..7].iter().map(|&b| u32::from(b)).sum();
            pkt[7] == 0xFFu8.wrapping_sub((sum & 0xFF) as u8)
        }
        ChecksumKind::Bit8 => {
            let sum: u32 = pkt[0..8].iter().map(|&b| u32::from(b)).sum();
            pkt[8] == 0xFFu8.wrapping_sub((sum & 0xFF) as u8)
        }
        ChecksumKind::None => true,
    }
}

/// Map known RongYuan `dev_id` (`Opcode 0x8F`) values to human-readable GamaKay model names.
pub fn model_name_for_dev_id(dev_id: u32) -> &'static str {
    match dev_id {
        3138 => "GamaKay TK75 HE V2 (RY5088 Tri-Mode 8K)",
        3167 => "GamaKay TK75 HE V2 (DK82)",
        3590 => "GamaKay TK75 TMR / HE (ANSI)",
        3591 => "GamaKay TK75 TMR / HE (ISO)",
        3833 => "GamaKay TK75 HE V2 (V5)",
        3834 => "GamaKay TK75 HE V2 (ISO V5)",
        3693 => "GamaKay NS75",
        _ => "GamaKay RY5088 Compatible Keyboard",
    }
}

/// 2.4 GHz Dongle wireless status decoded from `Opcode 0xF7`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DongleKeyboardStatus {
    pub is_can_read: bool,
    pub is_can_send: bool,
    pub is_online: bool,
    pub is_rf_boot: bool,
    pub battery_pct: u8,
}

/// Abstract HID communication channel so all protocol commands can be unit-tested offline
/// as well as executed against real USB / 2.4 GHz hardware.
pub trait HidChannel: Send {
    /// Active connection mode (`Usb`, `Dongle24G`, etc.).
    fn connection_mode(&self) -> ConnectionMode;

    /// Send a 64-byte Feature Report after encoding `checksum` and sleeping `post_delay_ms`.
    fn send_cmd(&mut self, pkt: &[u8], checksum: ChecksumKind, post_delay_ms: u64) -> Result<()>;

    /// Send a 64-byte Feature Report and read back the 64-byte Feature Report reply,
    /// verifying `reply[0] == pkt[0]`.
    fn query_cmd(
        &mut self,
        pkt: &[u8],
        checksum: ChecksumKind,
        send_delay_ms: u64,
        read_delay_ms: u64,
    ) -> Result<[u8; 64]>;

    /// Send a 64-byte Feature Report and read back a raw 64-byte data page (`0x8A`, `0x8B`, `0x90`, `0xE5`),
    /// where `reply[0..64]` contains raw payload bytes without an opcode echo header.
    fn query_raw_page(
        &mut self,
        pkt: &[u8],
        checksum: ChecksumKind,
        send_delay_ms: u64,
        read_delay_ms: u64,
    ) -> Result<[u8; 64]>;

    /// Poll a non-blocking 64-byte asynchronous input report from `MI_01` (`0xFFFF:0x0001`), if available.
    fn poll_event(&mut self) -> Result<Option<[u8; 64]>> {
        Ok(None)
    }

    /// Read current battery percentage `(0..=100)` and online flag.
    fn read_battery_status(&mut self) -> Result<(u8, bool)> {
        Ok((100, true))
    }

    /// USB `(VID, PID)` and OS device path metadata.
    fn transport_metadata(&self) -> (u16, u16, Option<String>, String) {
        (
            GAMAKAY_VID,
            TK75_HE_V2_PID,
            None,
            String::from("mock://tk75hev2"),
        )
    }
}

mod hid;
pub use hid::HidTransport;

/// Deterministic in-memory mock HID channel for unit tests.
#[derive(Default)]
pub struct MockTransport {
    pub sent_packets: Vec<[u8; 64]>,
    pub queued_replies: VecDeque<[u8; 64]>,
    pub queued_events: VecDeque<[u8; 64]>,
}

impl MockTransport {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push_reply(&mut self, reply: [u8; 64]) {
        self.queued_replies.push_back(reply);
    }
}

impl HidChannel for MockTransport {
    fn connection_mode(&self) -> ConnectionMode {
        ConnectionMode::Mock
    }

    fn send_cmd(&mut self, pkt: &[u8], checksum: ChecksumKind, _post_delay_ms: u64) -> Result<()> {
        let mut buf = [0u8; 64];
        let len = pkt.len().min(64);
        buf[..len].copy_from_slice(&pkt[..len]);
        apply_checksum(&mut buf, checksum);
        self.sent_packets.push(buf);
        Ok(())
    }

    fn query_cmd(
        &mut self,
        pkt: &[u8],
        checksum: ChecksumKind,
        send_delay_ms: u64,
        read_delay_ms: u64,
    ) -> Result<[u8; 64]> {
        let expected = pkt.first().copied().unwrap_or(0);
        let reply = self.query_raw_page(pkt, checksum, send_delay_ms, read_delay_ms)?;
        if reply[0] != expected {
            return Err(ProtocolError::OpcodeMismatch {
                expected,
                actual: reply[0],
            });
        }
        Ok(reply)
    }

    fn query_raw_page(
        &mut self,
        pkt: &[u8],
        checksum: ChecksumKind,
        _send_delay_ms: u64,
        _read_delay_ms: u64,
    ) -> Result<[u8; 64]> {
        self.send_cmd(pkt, checksum, 0)?;
        self.queued_replies
            .pop_front()
            .ok_or_else(|| ProtocolError::DeviceRefused("MockTransport reply queue empty".into()))
    }

    fn poll_event(&mut self) -> Result<Option<[u8; 64]>> {
        Ok(self.queued_events.pop_front())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_bit7_bootloader_enter_checksum() {
        // From PROTOCOL_RY5088.md: [0x7F, 0x55, 0xAA, 0x55, 0xAA, 0x00, 0x00] -> Bit7 checksum 0x82
        let mut pkt = [0u8; 64];
        pkt[0] = 0x7F;
        pkt[1] = 0x55;
        pkt[2] = 0xAA;
        pkt[3] = 0x55;
        pkt[4] = 0xAA;
        apply_checksum(&mut pkt, ChecksumKind::Bit7);
        assert_eq!(pkt[7], 0x82);
        assert!(verify_checksum(&pkt, ChecksumKind::Bit7));
    }

    #[test]
    fn test_bit8_led_param_checksum() {
        let mut pkt = [0u8; 64];
        pkt[0] = 0x07; // SET_LEDPARAM
        pkt[1] = 1; // AlwaysOn
        pkt[2] = 2; // Speed
        pkt[3] = 4; // Brightness
        pkt[4] = 7; // Normal single color
        pkt[5] = 0x00;
        pkt[6] = 0xFF;
        pkt[7] = 0x80; // Blue channel sits in pkt[7], so checksum MUST be at pkt[8]!
        apply_checksum(&mut pkt, ChecksumKind::Bit8);
        assert_eq!(pkt[7], 0x80, "Bit8 must not overwrite Blue byte at pkt[7]");
        let sum8: u32 = pkt[0..8].iter().map(|&b| u32::from(b)).sum();
        assert_eq!(pkt[8], 0xFFu8.wrapping_sub((sum8 & 0xFF) as u8));
        assert!(verify_checksum(&pkt, ChecksumKind::Bit8));
    }
}
