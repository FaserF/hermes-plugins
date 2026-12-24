//! Open Home Assistant HID Sub-Protocol (`0xB0`–`0xB4`) for Bidirectional Smart-Home Control
//! and Dedicated Non-Typing `KC_HA_01..KC_HA_32` Key Triggers.

use serde::{Deserialize, Serialize};

use crate::commands::lighting::Rgb;
use crate::transport::{ProtocolError, Result};

pub const CMD_HA_GET_CAPABILITIES: u8 = 0xB0;
pub const CMD_HA_SET_ZONE_OVERLAY: u8 = 0xB1;
pub const CMD_HA_SCREEN_WIDGET: u8 = 0xB2;
pub const CMD_HA_KEY_EVENT: u8 = 0xB3;
pub const CMD_HA_TELEMETRY_REPORT: u8 = 0xB4;

/// Capabilities reported by `0xB0` (`HA_GET_CAPABILITIES`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HaCapabilities {
    pub protocol_rev: u8,
    pub key_count: u8,
    pub side_zones: u8,
    pub tft_width: u16,
    pub tft_height: u16,
    pub battery_pct: u8,
    pub link_mode: u8, // 0=USB, 1=2.4G, 2=BLE
}

/// Visual effect for a non-destructive RAM LED alert overlay (`0xB1`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum HaOverlayEffect {
    Solid = 0,
    Blink = 1,
    Pulse = 2,
    Clear = 3,
}

impl HaOverlayEffect {
    pub const fn from_wire(b: u8) -> Self {
        match b {
            1 => Self::Blink,
            2 => Self::Pulse,
            3 => Self::Clear,
            _ => Self::Solid,
        }
    }
}

/// Non-destructive RAM LED zone overlay (`0xB1` `HA_SET_ZONE_OVERLAY`).
///
/// Composited in real-time over Windows 11 Dynamic Lighting / Ambilight / Hardware RGB!
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HaZoneOverlay {
    pub overlay_id: u8,
    pub effect: HaOverlayEffect,
    pub color: Rgb,
    /// Optional auto-expire TTL in seconds (`0` = until cleared).
    pub ttl_sec: u8,
    /// 128-bit matrix slot mask (`bit s` = `matrix_slot s`).
    pub slot_mask: u128,
}

impl HaZoneOverlay {
    pub fn from_slots(
        overlay_id: u8,
        effect: HaOverlayEffect,
        color: Rgb,
        ttl_sec: u8,
        slots: &[u8],
    ) -> Self {
        let mut mask = 0u128;
        for &s in slots {
            if s < 128 {
                mask |= 1u128 << s;
            }
        }
        Self {
            overlay_id: overlay_id.min(7),
            effect,
            color,
            ttl_sec,
            slot_mask: mask,
        }
    }

    pub fn encode_packet(&self) -> [u8; 64] {
        let mut pkt = [0u8; 64];
        pkt[0] = CMD_HA_SET_ZONE_OVERLAY;
        pkt[1] = self.overlay_id.min(7);
        pkt[2] = self.effect as u8;
        pkt[3] = self.color.r;
        pkt[4] = self.color.g;
        pkt[5] = self.color.b;
        pkt[6] = self.ttl_sec;
        pkt[8..24].copy_from_slice(&self.slot_mask.to_le_bytes());
        pkt
    }

    pub fn decode_packet(pkt: &[u8; 64]) -> Result<Self> {
        if pkt[0] != CMD_HA_SET_ZONE_OVERLAY {
            return Err(ProtocolError::OpcodeMismatch {
                expected: CMD_HA_SET_ZONE_OVERLAY,
                actual: pkt[0],
            });
        }
        let mut mask_bytes = [0u8; 16];
        mask_bytes.copy_from_slice(&pkt[8..24]);
        Ok(Self {
            overlay_id: pkt[1],
            effect: HaOverlayEffect::from_wire(pkt[2]),
            color: Rgb::new(pkt[3], pkt[4], pkt[5]),
            ttl_sec: pkt[6],
            slot_mask: u128::from_le_bytes(mask_bytes),
        })
    }
}

/// Compact 64-byte widget update (`0xB2` `HA_SCREEN_WIDGET`) for on-MCU rendering on open firmware.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HaScreenWidget {
    pub widget_id: u8,
    pub icon_id: u8,
    pub accent: Rgb,
    pub title: String,
    pub value: String,
}

impl HaScreenWidget {
    pub fn encode_packet(&self) -> [u8; 64] {
        let mut pkt = [0u8; 64];
        pkt[0] = CMD_HA_SCREEN_WIDGET;
        pkt[1] = self.widget_id;
        pkt[2] = self.icon_id;
        pkt[3] = self.accent.r;
        pkt[4] = self.accent.g;
        pkt[5] = self.accent.b;

        let title_bytes = self.title.as_bytes();
        let t_len = title_bytes.len().min(24);
        pkt[8..8 + t_len].copy_from_slice(&title_bytes[..t_len]);

        let val_bytes = self.value.as_bytes();
        let v_len = val_bytes.len().min(32);
        pkt[32..32 + v_len].copy_from_slice(&val_bytes[..v_len]);
        pkt
    }
}

/// Smart-Home key action type (`0xB3` `HA_KEY_EVENT`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum HaKeyEventType {
    Press = 1,
    Release = 2,
    LongPress = 3,
    DoubleTap = 4,
}

impl HaKeyEventType {
    pub const fn from_wire(b: u8) -> Option<Self> {
        match b {
            1 => Some(Self::Press),
            2 => Some(Self::Release),
            3 => Some(Self::LongPress),
            4 => Some(Self::DoubleTap),
            _ => None,
        }
    }
}

/// Asynchronous `KC_HA_*` Smart-Home key or knob event (`0xB3` `HA_KEY_EVENT`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HaKeyEvent {
    /// `1..=32` for `KC_HA_01..KC_HA_32`, `100=KnobCW`, `101=KnobCCW`, `102=KnobPress`.
    pub action_id: u8,
    pub event_type: HaKeyEventType,
    pub active_layer: u8,
}

impl HaKeyEvent {
    pub fn decode_packet(pkt: &[u8; 64]) -> Option<Self> {
        if pkt[0] != CMD_HA_KEY_EVENT {
            return None;
        }
        Some(Self {
            action_id: pkt[1],
            event_type: HaKeyEventType::from_wire(pkt[2])?,
            active_layer: pkt[3],
        })
    }

    pub fn encode_packet(self) -> [u8; 64] {
        let mut pkt = [0u8; 64];
        pkt[0] = CMD_HA_KEY_EVENT;
        pkt[1] = self.action_id;
        pkt[2] = self.event_type as u8;
        pkt[3] = self.active_layer;
        pkt
    }
}

/// Telemetry report (`0xB4` `HA_TELEMETRY_REPORT`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct HaTelemetry {
    pub battery_pct: u8,
    pub charging: bool,
    pub active_profile: u8,
    pub os_mode: u8,
    pub ambient_temp_c: i8,
}

impl HaTelemetry {
    pub fn decode_packet(pkt: &[u8; 64]) -> Option<Self> {
        if pkt[0] != CMD_HA_TELEMETRY_REPORT {
            return None;
        }
        Some(Self {
            battery_pct: pkt[1].min(100),
            charging: pkt[2] != 0,
            active_profile: pkt[3],
            os_mode: pkt[4],
            ambient_temp_c: pkt[5] as i8,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_zone_overlay_roundtrip() {
        let ov = HaZoneOverlay::from_slots(
            0,
            HaOverlayEffect::Pulse,
            Rgb::new(255, 30, 0),
            30,
            &[0, 6, 12], // Esc, F1, F2
        );
        let pkt = ov.encode_packet();
        let decoded = HaZoneOverlay::decode_packet(&pkt).unwrap();
        assert_eq!(decoded, ov);
        assert_ne!(decoded.slot_mask & (1 << 0), 0);
        assert_ne!(decoded.slot_mask & (1 << 6), 0);
        assert_eq!(decoded.slot_mask & (1 << 1), 0);
    }
}
