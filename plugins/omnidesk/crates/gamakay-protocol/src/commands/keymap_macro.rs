//! Polling Rate, Active Profile, Debounce, Keyboard Options, Wireless Sleep Timers,
//! Keymap / Fn Layer Remapping (including `KC_HA_*` Smart-Home Triggers), and Hardware Macros.

use serde::{Deserialize, Serialize};

use crate::layout_tk75_iso::MATRIX_SLOTS;
use crate::transport::{ProtocolError, Result};

pub const CMD_SET_RESET: u8 = 0x01;
pub const CMD_SET_REPORT_RATE: u8 = 0x03;
pub const CMD_GET_REPORT_RATE: u8 = 0x83;
pub const CMD_SET_PROFILE: u8 = 0x04;
pub const CMD_GET_PROFILE: u8 = 0x84;
pub const CMD_SET_DEBOUNCE: u8 = 0x06;
pub const CMD_GET_DEBOUNCE: u8 = 0x86;
pub const CMD_SET_KBOPTION: u8 = 0x09;
pub const CMD_GET_KBOPTION: u8 = 0x89;
pub const CMD_SET_KEYMATRIX: u8 = 0x0A;
pub const CMD_GET_KEYMATRIX: u8 = 0x8A;
pub const CMD_SET_MACRO: u8 = 0x0B;
pub const CMD_GET_MACRO: u8 = 0x8B;
pub const CMD_SET_FN: u8 = 0x10;
pub const CMD_GET_FN: u8 = 0x90;
pub const CMD_SET_SLEEPTIME: u8 = 0x11;
pub const CMD_GET_SLEEPTIME: u8 = 0x91;
pub const CMD_SET_AUTOOSEN: u8 = 0x17;
pub const CMD_GET_AUTOOSEN: u8 = 0x97;

/// USB / 2.4 GHz hardware polling rate (`125 Hz ..= 8000 Hz`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PollingRate {
    Hz8000,
    Hz4000,
    Hz2000,
    Hz1000,
    Hz500,
    Hz250,
    Hz125,
}

impl PollingRate {
    pub const fn to_wire(self) -> u8 {
        match self {
            Self::Hz8000 => 0,
            Self::Hz4000 => 1,
            Self::Hz2000 => 2,
            Self::Hz1000 => 3,
            Self::Hz500 => 4,
            Self::Hz250 => 5,
            Self::Hz125 => 6,
        }
    }

    pub const fn from_wire(b: u8) -> Option<Self> {
        match b {
            0 => Some(Self::Hz8000),
            1 => Some(Self::Hz4000),
            2 => Some(Self::Hz2000),
            3 => Some(Self::Hz1000),
            4 => Some(Self::Hz500),
            5 => Some(Self::Hz250),
            6 => Some(Self::Hz125),
            _ => None,
        }
    }

    pub const fn as_hz(self) -> u16 {
        match self {
            Self::Hz8000 => 8000,
            Self::Hz4000 => 4000,
            Self::Hz2000 => 2000,
            Self::Hz1000 => 1000,
            Self::Hz500 => 500,
            Self::Hz250 => 250,
            Self::Hz125 => 125,
        }
    }

    pub const fn from_hz(hz: u16) -> Option<Self> {
        match hz {
            8000 => Some(Self::Hz8000),
            4000 => Some(Self::Hz4000),
            2000 => Some(Self::Hz2000),
            1000 => Some(Self::Hz1000),
            500 => Some(Self::Hz500),
            250 => Some(Self::Hz250),
            125 => Some(Self::Hz125),
            _ => None,
        }
    }
}

/// Active OS layout mode (`0x09` / `0x89` & `0x10` / `0x90`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum OsMode {
    #[default]
    Windows = 0,
    Mac = 1,
    Ios = 2,
    Android = 3,
}

impl OsMode {
    pub const fn from_wire(b: u8) -> Self {
        match b {
            1 => Self::Mac,
            2 => Self::Ios,
            3 => Self::Android,
            _ => Self::Windows,
        }
    }
}

/// Global keyboard behavior options (`Opcode 0x09` / `0x89`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardOptions {
    pub os_mode: OsMode,
    pub fn_layer: u8,
    pub anti_mistouch: bool,
    /// Rapid-Trigger stabilization filter in `ms` (`0`, `25`, `50`, `75`, `100`, `125`).
    pub rt_stability_ms: u8,
    pub wasd_arrow_swap: bool,
}

/// Wireless idle & deep-sleep timers in seconds (`Opcode 0x11` / `0x91`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SleepTimers {
    pub bt_idle_sec: u16,
    pub dongle_24g_idle_sec: u16,
    pub bt_deep_sec: u16,
    pub dongle_24g_deep_sec: u16,
}

impl Default for SleepTimers {
    fn default() -> Self {
        Self {
            bt_idle_sec: 120,
            dongle_24g_idle_sec: 120,
            bt_deep_sec: 28 * 60,
            dongle_24g_deep_sec: 28 * 60,
        }
    }
}

/// Structured 4-byte RY5088 key assignment (`[b0, b1, b2, b3]`), extended with
/// `SmartHomeTrigger` (`KC_HA_01..KC_HA_32`) for Home Assistant automation triggers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum KeyAssignment {
    Disabled,
    StandardKey {
        modifiers: u8,
        key: u8,
        key2: u8,
    },
    MouseButton {
        button_code: u8,
    },
    ConsumerMedia {
        usage_id: u16,
    },
    ProfileSwitch {
        profile: u8,
    },
    Macro {
        play_mode: u8,
        macro_index: u8,
    },
    FnModifier {
        layer_op: u8,
    },
    LightingControl {
        sub_a: u8,
        sub_b: u8,
    },
    WirelessChannel {
        channel: u8,
    },
    ModTapKey {
        tap_key: u8,
        hold_key: u8,
        hold_ms: u16,
    },
    /// Open Home Assistant Smart-Home key (`KC_HA_01..KC_HA_32`, `action_id = 1..=32`).
    SmartHomeTrigger {
        action_id: u8,
    },
    Raw {
        bytes: [u8; 4],
    },
}

impl KeyAssignment {
    pub const fn to_matrix_bytes(self) -> [u8; 4] {
        match self {
            Self::Disabled => [0, 0, 0, 0],
            Self::StandardKey {
                modifiers,
                key,
                key2,
            } => [0, modifiers, key, key2],
            Self::MouseButton { button_code } => [1, 0, button_code, 0],
            Self::ConsumerMedia { usage_id } => [
                3,
                0,
                (usage_id & 0xFF) as u8,
                ((usage_id >> 8) & 0xFF) as u8,
            ],
            Self::ProfileSwitch { profile } => [8, 0, 4, profile],
            Self::Macro {
                play_mode,
                macro_index,
            } => [9, play_mode, macro_index, 0],
            Self::FnModifier { layer_op } => [10, layer_op, 0, 0],
            Self::LightingControl { sub_a, sub_b } => [13, sub_a, sub_b, 0],
            Self::WirelessChannel { channel } => [14, 0, channel, 0],
            Self::ModTapKey {
                tap_key,
                hold_key,
                hold_ms,
            } => [24, tap_key, hold_key, (hold_ms / 10) as u8],
            Self::SmartHomeTrigger { action_id } => [0xB3, action_id, 0, 0],
            Self::Raw { bytes } => bytes,
        }
    }

    pub const fn from_matrix_bytes(b: [u8; 4]) -> Self {
        match b {
            [0, 0, 0, 0] => Self::Disabled,
            [0, modifiers, key, key2] => Self::StandardKey {
                modifiers,
                key,
                key2,
            },
            [1, 0, button_code, 0] => Self::MouseButton { button_code },
            [3, 0, lo, hi] => Self::ConsumerMedia {
                usage_id: (lo as u16) | ((hi as u16) << 8),
            },
            [8, 0, 4, profile] => Self::ProfileSwitch { profile },
            [9, play_mode, macro_index, 0] => Self::Macro {
                play_mode,
                macro_index,
            },
            [10, layer_op, 0, 0] => Self::FnModifier { layer_op },
            [13, sub_a, sub_b, 0] => Self::LightingControl { sub_a, sub_b },
            [14, 0, channel, 0] => Self::WirelessChannel { channel },
            [24, tap_key, hold_key, t10] => Self::ModTapKey {
                tap_key,
                hold_key,
                hold_ms: (t10 as u16) * 10,
            },
            [0xB3, action_id, 0, 0] => Self::SmartHomeTrigger { action_id },
            other => Self::Raw { bytes: other },
        }
    }
}

/// Hardware macro step (`Opcode 0x0B` / `0x8B`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum MacroStep {
    Key {
        hid_usage: u8,
        down: bool,
        delay_ms: u16,
    },
    MouseButton {
        button_code: u8, // 240=Left, 241=Right, 242=Middle, 243=Back, 244=Forward
        down: bool,
        delay_ms: u16,
    },
    MouseMove {
        dx: i8,
        dy: i8,
        delay_ms: u16,
    },
}

/// Complete hardware macro slot (`256 bytes` max).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MacroDefinition {
    pub repeat_count: u16,
    pub steps: Vec<MacroStep>,
}

impl MacroDefinition {
    /// Serialize into the exact 256-byte RY5088 macro buffer (`macroEventToByte` in `index.1cb9815b.js`).
    pub fn to_bytes(&self) -> Result<[u8; 256]> {
        let mut buf = [0u8; 256];
        buf[0..2].copy_from_slice(&self.repeat_count.to_le_bytes());
        let mut cursor = 2usize;

        for step in &self.steps {
            let encoded: Vec<u8> = match *step {
                MacroStep::Key {
                    hid_usage,
                    down,
                    delay_ms,
                }
                | MacroStep::MouseButton {
                    button_code: hid_usage,
                    down,
                    delay_ms,
                } => {
                    if delay_ms <= 127 && delay_ms > 0 {
                        let d = delay_ms as u8;
                        vec![hid_usage, if down { d | 0x80 } else { d }]
                    } else {
                        let [lo, hi] = delay_ms.to_le_bytes();
                        vec![hid_usage, if down { 0x80 } else { 0x00 }, lo, hi]
                    }
                }
                MacroStep::MouseMove { dx, dy, delay_ms } => {
                    if delay_ms <= 127 && delay_ms > 0 {
                        vec![249, delay_ms as u8, dx as u8, dy as u8]
                    } else {
                        let [lo, hi] = delay_ms.to_le_bytes();
                        vec![249, 0, dx as u8, dy as u8, lo, hi]
                    }
                }
            };
            if cursor + encoded.len() > 256 {
                return Err(ProtocolError::InvalidParameter(
                    "Macro exceeds 256-byte hardware slot capacity".into(),
                ));
            }
            buf[cursor..cursor + encoded.len()].copy_from_slice(&encoded);
            cursor += encoded.len();
        }
        Ok(buf)
    }

    /// Decode a 256-byte RY5088 hardware macro buffer (`buffToMacroEvents` in `29ac6b74.js`).
    pub fn from_bytes(buf: &[u8]) -> Self {
        if buf.len() < 6 {
            return Self {
                repeat_count: 1,
                steps: Vec::new(),
            };
        }
        let repeat_count = u16::from_le_bytes([buf[0], buf[1]]);
        let mut steps = Vec::new();
        let mut i = 2usize;

        while i + 2 <= buf.len() {
            if i + 4 <= buf.len() && buf[i..i + 4] == [0, 0, 0, 0] {
                break;
            }
            let code = buf[i];
            if code == 0 {
                break;
            }
            if code == 249 {
                if i + 4 > buf.len() {
                    break;
                }
                let d_byte = buf[i + 1];
                let dx = buf[i + 2] as i8;
                let dy = buf[i + 3] as i8;
                if d_byte != 0 {
                    steps.push(MacroStep::MouseMove {
                        dx,
                        dy,
                        delay_ms: u16::from(d_byte >> 1),
                    });
                    i += 4;
                } else if i + 6 <= buf.len() {
                    let delay_ms = u16::from_le_bytes([buf[i + 4], buf[i + 5]]);
                    steps.push(MacroStep::MouseMove { dx, dy, delay_ms });
                    i += 6;
                } else {
                    break;
                }
            } else {
                let flag = buf[i + 1];
                let down = flag > 127;
                let inline_delay = flag & 0x7F;
                let (delay_ms, advance) = if inline_delay != 0 {
                    (u16::from(inline_delay), 2usize)
                } else if i + 4 <= buf.len() {
                    (u16::from_le_bytes([buf[i + 2], buf[i + 3]]), 4usize)
                } else {
                    break;
                };

                if (4..=239).contains(&code) {
                    steps.push(MacroStep::Key {
                        hid_usage: code,
                        down,
                        delay_ms,
                    });
                } else if (240..=244).contains(&code) {
                    steps.push(MacroStep::MouseButton {
                        button_code: code,
                        down,
                        delay_ms,
                    });
                }
                i += advance;
            }
        }

        Self {
            repeat_count,
            steps,
        }
    }
}

/// Encode single-slot key remap packet (`setKeyConfigSimple`, `Opcode 0x0A`).
pub fn encode_set_single_key(
    profile: u8,
    matrix_slot: u8,
    layer_enable: bool,
    sub_layer: u8,
    assignment: KeyAssignment,
) -> Result<[u8; 64]> {
    if usize::from(matrix_slot) >= MATRIX_SLOTS {
        return Err(ProtocolError::InvalidParameter(format!(
            "matrix_slot {matrix_slot} out of range 0..128"
        )));
    }
    let mut pkt = [0u8; 64];
    pkt[0] = CMD_SET_KEYMATRIX;
    pkt[1] = profile.min(3);
    pkt[2] = matrix_slot;
    pkt[5] = u8::from(layer_enable);
    pkt[6] = sub_layer;
    pkt[8..12].copy_from_slice(&assignment.to_matrix_bytes());
    Ok(pkt)
}

/// Encode single-slot Fn-layer key remap packet (`setFnKeyConfigSimple`, `Opcode 0x10`).
pub fn encode_set_single_fn_key(
    os_mode: OsMode,
    fn_layer: u8,
    matrix_slot: u8,
    assignment: KeyAssignment,
) -> Result<[u8; 64]> {
    if usize::from(matrix_slot) >= MATRIX_SLOTS {
        return Err(ProtocolError::InvalidParameter(format!(
            "matrix_slot {matrix_slot} out of range 0..128"
        )));
    }
    let mut pkt = [0u8; 64];
    pkt[0] = CMD_SET_FN;
    pkt[1] = os_mode as u8;
    pkt[2] = fn_layer;
    pkt[3] = matrix_slot;
    pkt[8..12].copy_from_slice(&assignment.to_matrix_bytes());
    Ok(pkt)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_macro_roundtrip() {
        let m = MacroDefinition {
            repeat_count: 2,
            steps: vec![
                MacroStep::Key {
                    hid_usage: 20, // Q
                    down: true,
                    delay_ms: 15,
                },
                MacroStep::Key {
                    hid_usage: 20,
                    down: false,
                    delay_ms: 300,
                },
            ],
        };
        let raw = m.to_bytes().unwrap();
        let parsed = MacroDefinition::from_bytes(&raw);
        assert_eq!(parsed, m);
    }

    #[test]
    fn test_smart_home_key_tuple_roundtrip() {
        let k = KeyAssignment::SmartHomeTrigger { action_id: 7 };
        let b = k.to_matrix_bytes();
        assert_eq!(b, [0xB3, 7, 0, 0]);
        assert_eq!(KeyAssignment::from_matrix_bytes(b), k);
    }
}
