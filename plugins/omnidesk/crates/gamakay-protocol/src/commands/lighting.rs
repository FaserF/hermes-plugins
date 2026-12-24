//! Per-key RGB, Side Lightbar, Static/Animated User Layers, and 60 Hz Zero-Flash-Wear RAM Streaming (`Opcode 0x0F`).

use serde::{Deserialize, Serialize};

use crate::layout_tk75_iso::RGB_STREAM_SLOTS;
use crate::transport::{ChecksumKind, ProtocolError, Result};

pub const CMD_SET_LEDPARAM: u8 = 0x07;
pub const CMD_GET_LEDPARAM: u8 = 0x87;
pub const CMD_SET_SLEDPARAM: u8 = 0x08;
pub const CMD_GET_SLEDPARAM: u8 = 0x88;
pub const CMD_SET_USERPIC: u8 = 0x0C;
pub const CMD_GET_USERPIC: u8 = 0x8C;
pub const CMD_SEND_SYNC_COLOR: u8 = 0x0F;
pub const CMD_SET_USERGIF: u8 = 0x12;
pub const CMD_GET_LEDONOFF: u8 = 0x85;

const MAX_SPEED: u8 = 4;
const FLAG_DAZZLE: u8 = 8;
const FLAG_NORMAL: u8 = 7;

/// RGB888 color value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct Rgb {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

impl Rgb {
    pub const BLACK: Self = Self { r: 0, g: 0, b: 0 };
    pub const WHITE: Self = Self {
        r: 255,
        g: 255,
        b: 255,
    };

    pub const fn new(r: u8, g: u8, b: u8) -> Self {
        Self { r, g, b }
    }

    pub fn from_u24(val: u32) -> Self {
        Self {
            r: ((val >> 16) & 0xFF) as u8,
            g: ((val >> 8) & 0xFF) as u8,
            b: (val & 0xFF) as u8,
        }
    }

    pub const fn to_u24(self) -> u32 {
        ((self.r as u32) << 16) | ((self.g as u32) << 8) | (self.b as u32)
    }

    /// Parse `#RRGGBB` or `RRGGBB` hex string.
    pub fn from_hex(s: &str) -> Result<Self> {
        let trimmed = s.trim().trim_start_matches('#').trim_start_matches("0x");
        if trimmed.len() != 6 {
            return Err(ProtocolError::InvalidParameter(format!(
                "Expected 6-digit hex RGB color, got '{s}'"
            )));
        }
        let val = u32::from_str_radix(trimmed, 16)
            .map_err(|e| ProtocolError::InvalidParameter(format!("Invalid hex RGB '{s}': {e}")))?;
        Ok(Self::from_u24(val))
    }

    pub fn to_hex(self) -> String {
        format!("#{:02X}{:02X}{:02X}", self.r, self.g, self.b)
    }

    /// Apply brightness scaling (`0..=255`).
    pub fn scale(self, alpha: u8) -> Self {
        let a = u16::from(alpha);
        Self {
            r: ((u16::from(self.r) * a) / 255) as u8,
            g: ((u16::from(self.g) * a) / 255) as u8,
            b: ((u16::from(self.b) * a) / 255) as u8,
        }
    }
}

/// All 26 hardware per-key lighting modes from `LightList` in `29ac6b74.js`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum MainLightEffect {
    Off = 0,
    AlwaysOn = 1,
    Breath = 2,
    Neon = 3,
    Wave = 4,
    Ripple = 5,
    Raindrop = 6,
    Snake = 7,
    PressAction = 8,
    Converge = 9,
    SineWave = 10,
    Kaleidoscope = 11,
    LineWave = 12,
    UserPicture = 13,
    Laser = 14,
    CircleWave = 15,
    Dazzling = 16,
    RainDown = 17,
    Meteor = 18,
    PressActionOff = 19,
    MusicFollow3 = 20,
    /// Required active mode for `Opcode 0x0F` real-time PC/LampArray/Ambilight RGB streaming!
    ScreenColor = 21,
    MusicFollow2 = 22,
    Train = 23,
    Fireworks = 24,
    UserColor = 25,
}

impl MainLightEffect {
    pub fn from_id(id: u8) -> Option<Self> {
        match id {
            0 => Some(Self::Off),
            1 => Some(Self::AlwaysOn),
            2 => Some(Self::Breath),
            3 => Some(Self::Neon),
            4 => Some(Self::Wave),
            5 => Some(Self::Ripple),
            6 => Some(Self::Raindrop),
            7 => Some(Self::Snake),
            8 => Some(Self::PressAction),
            9 => Some(Self::Converge),
            10 => Some(Self::SineWave),
            11 => Some(Self::Kaleidoscope),
            12 => Some(Self::LineWave),
            13 => Some(Self::UserPicture),
            14 => Some(Self::Laser),
            15 => Some(Self::CircleWave),
            16 => Some(Self::Dazzling),
            17 => Some(Self::RainDown),
            18 => Some(Self::Meteor),
            19 => Some(Self::PressActionOff),
            20 => Some(Self::MusicFollow3),
            21 => Some(Self::ScreenColor),
            22 => Some(Self::MusicFollow2),
            23 => Some(Self::Train),
            24 => Some(Self::Fireworks),
            25 => Some(Self::UserColor),
            _ => None,
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        let n = name.trim().to_ascii_lowercase().replace(['-', ' '], "_");
        match n.as_str() {
            "off" | "lightoff" => Some(Self::Off),
            "on" | "solid" | "always_on" | "lightalwayson" => Some(Self::AlwaysOn),
            "breath" | "breathing" | "lightbreath" => Some(Self::Breath),
            "neon" | "lightneon" => Some(Self::Neon),
            "wave" | "lightwave" => Some(Self::Wave),
            "ripple" | "lightripple" => Some(Self::Ripple),
            "raindrop" | "lightraindrop" => Some(Self::Raindrop),
            "snake" | "lightsnake" => Some(Self::Snake),
            "press" | "press_action" | "reactive" => Some(Self::PressAction),
            "converge" | "lightconverage" => Some(Self::Converge),
            "sine" | "sine_wave" => Some(Self::SineWave),
            "kaleidoscope" => Some(Self::Kaleidoscope),
            "line_wave" => Some(Self::LineWave),
            "user_picture" | "custom" => Some(Self::UserPicture),
            "laser" => Some(Self::Laser),
            "circle_wave" => Some(Self::CircleWave),
            "dazzling" | "rainbow" => Some(Self::Dazzling),
            "rain_down" | "rain" => Some(Self::RainDown),
            "meteor" => Some(Self::Meteor),
            "press_action_off" => Some(Self::PressActionOff),
            "music" | "music_follow3" => Some(Self::MusicFollow3),
            "screen" | "screen_color" | "sync" => Some(Self::ScreenColor),
            "music_follow2" => Some(Self::MusicFollow2),
            "train" => Some(Self::Train),
            "fireworks" => Some(Self::Fireworks),
            "user_color" => Some(Self::UserColor),
            _ => None,
        }
    }

    pub const fn all() -> &'static [Self] {
        &[
            Self::Off,
            Self::AlwaysOn,
            Self::Breath,
            Self::Neon,
            Self::Wave,
            Self::Ripple,
            Self::Raindrop,
            Self::Snake,
            Self::PressAction,
            Self::Converge,
            Self::SineWave,
            Self::Kaleidoscope,
            Self::LineWave,
            Self::UserPicture,
            Self::Laser,
            Self::CircleWave,
            Self::Dazzling,
            Self::RainDown,
            Self::Meteor,
            Self::PressActionOff,
            Self::MusicFollow3,
            Self::ScreenColor,
            Self::MusicFollow2,
            Self::Train,
            Self::Fireworks,
            Self::UserColor,
        ]
    }
}

/// Side lightbar effects (`0x08` / `0x88`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum SideLightEffect {
    Off = 0,
    AlwaysOn = 1,
    Breath = 2,
    Neon = 3,
    Wave = 4,
    Snake = 5,
    MusicFollow2 = 6,
}

impl SideLightEffect {
    pub fn from_id(id: u8) -> Option<Self> {
        match id {
            0 => Some(Self::Off),
            1 => Some(Self::AlwaysOn),
            2 => Some(Self::Breath),
            3 => Some(Self::Neon),
            4 => Some(Self::Wave),
            5 => Some(Self::Snake),
            6 => Some(Self::MusicFollow2),
            _ => None,
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        let n = name.trim().to_ascii_lowercase().replace(['-', ' '], "_");
        match n.as_str() {
            "off" => Some(Self::Off),
            "on" | "solid" | "always_on" => Some(Self::AlwaysOn),
            "breath" | "breathing" => Some(Self::Breath),
            "neon" => Some(Self::Neon),
            "wave" => Some(Self::Wave),
            "snake" => Some(Self::Snake),
            "music" | "music_follow2" => Some(Self::MusicFollow2),
            _ => None,
        }
    }
}

/// Main matrix lighting configuration (`0x07` / `0x87`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct LightSetting {
    pub effect: MainLightEffect,
    /// Animation speed (`0..=4`).
    pub speed: u8,
    /// Hardware brightness step (`0..=4`).
    pub brightness: u8,
    /// Sub-option / direction / user-pic slot (`0..=7`).
    pub option: u8,
    /// Rainbow/dazzle multicolor toggle.
    pub dazzle: bool,
    /// Static RGB color.
    pub color: Rgb,
}

impl Default for LightSetting {
    fn default() -> Self {
        Self {
            effect: MainLightEffect::AlwaysOn,
            speed: 2,
            brightness: 4,
            option: 0,
            dazzle: false,
            color: Rgb::new(0, 180, 255),
        }
    }
}

/// Side lightbar configuration (`0x08` / `0x88`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SideLightSetting {
    pub effect: SideLightEffect,
    /// Animation speed (`0..=4`).
    pub speed: u8,
    /// Brightness (`0..=4`).
    pub brightness: u8,
    pub option: u8,
    pub dazzle: bool,
    pub color: Rgb,
}

impl Default for SideLightSetting {
    fn default() -> Self {
        Self {
            effect: SideLightEffect::Wave,
            speed: 2,
            brightness: 4,
            option: 0,
            dazzle: true,
            color: Rgb::new(0, 180, 255),
        }
    }
}

mod codecs;
pub use codecs::{
    decode_get_light_setting, decode_get_side_light_setting, encode_set_light_setting,
    encode_set_side_light_setting, encode_sync_color_packets, encode_user_gif_frame,
    encode_user_pic_packets,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sync_color_packet_framing() {
        let mut slots = [Rgb::BLACK; RGB_STREAM_SLOTS];
        slots[0] = Rgb::new(0x12, 0x34, 0x56); // Escape at slot 0
        slots[125] = Rgb::new(0xAA, 0xBB, 0xCC); // Last active slot
        let pkts = encode_sync_color_packets(&slots);
        assert_eq!(pkts[0][0..5], [0x0F, 1, 0, 56, 0]);
        assert_eq!(pkts[0][8..11], [0x12, 0x34, 0x56]);
        assert_eq!(pkts[6][0..5], [0x0F, 1, 6, 56, 1]); // is_last = 1 on page 6
        // Slot 125 starts at byte 375 -> page 6 offset (375 - 336) = 39 -> pkt[8 + 39] = pkt[47]
        assert_eq!(pkts[6][47..50], [0xAA, 0xBB, 0xCC]);
    }

    #[test]
    fn test_light_setting_roundtrip() {
        let orig = LightSetting {
            effect: MainLightEffect::Wave,
            speed: 3,
            brightness: 4,
            option: 1,
            dazzle: false,
            color: Rgb::WHITE,
        };
        let (set_pkt, csum) = encode_set_light_setting(&orig);
        assert_eq!(csum, ChecksumKind::Bit8);
        let mut reply = set_pkt;
        reply[0] = CMD_GET_LEDPARAM;
        let decoded = decode_get_light_setting(&reply).unwrap();
        assert_eq!(decoded, orig);
    }
}
