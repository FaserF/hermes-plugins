//! 128×128 `RGB565` TFT LCD Engine: RTC Clock Sync (`0x28`), System Telemetry (`0x22`),
//! Image/GIF Frame Encoding (`0xA5`/`0x25`), and Home Assistant Notification Card Renderer.

use std::path::Path;

use ab_glyph::{Font, FontArc, PxScale, ScaleFont};
use image::{DynamicImage, GenericImageView, Rgba, RgbaImage, imageops::FilterType};
use serde::{Deserialize, Serialize};

use crate::commands::lighting::Rgb;
use crate::transport::{ProtocolError, Result};

pub const TFT_WIDTH: u32 = 128;
pub const TFT_HEIGHT: u32 = 128;
pub const TFT_RGB565_FRAME_BYTES: usize = (TFT_WIDTH as usize) * (TFT_HEIGHT as usize) * 2; // 32,768

pub const CMD_SET_OLEDOPTION: u8 = 0x22;
pub const CMD_SET_TFTLCDDATA: u8 = 0x25;
pub const CMD_SET_OLEDLANGUAGE: u8 = 0x27;
pub const CMD_SET_OLEDCLOCK: u8 = 0x28;
pub const CMD_GET_TFTLCDDATA: u8 = 0xA5;
pub const CMD_SET_FLASHCHIPERASE: u8 = 0xAC;
pub const CMD_GET_OLED_VERSION: u8 = 0xAD;
pub const CMD_GET_MLED_VERSION: u8 = 0xAE;

/// Real-time clock timestamp pushed to the keyboard's TFT screen (`Opcode 0x28`, RAM-only).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RtcTimestamp {
    pub year: u16,
    pub month: u8,
    pub day: u8,
    pub hour: u8,
    pub minute: u8,
    pub second: u8,
    #[serde(default = "default_date_format")]
    pub date_format: u8,
}

fn default_date_format() -> u8 {
    2 // 2 = DD.MM.YY German standard
}

impl RtcTimestamp {
    /// Read the local host date and time on Windows using `GetLocalTime`.
    #[cfg(target_os = "windows")]
    pub fn now_local() -> Self {
        unsafe {
            let st = windows::Win32::System::SystemInformation::GetLocalTime();
            Self {
                year: st.wYear,
                month: st.wMonth as u8,
                day: st.wDay as u8,
                hour: st.wHour as u8,
                minute: st.wMinute as u8,
                second: st.wSecond as u8,
                date_format: 2,
            }
        }
    }

    /// Fallback implementation for non-Windows platforms.
    #[cfg(not(target_os = "windows"))]
    pub fn now_local() -> Self {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let days = secs.div_euclid(86_400);
        let rem = secs.rem_euclid(86_400);
        let z = days + 719_468;
        let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
        let doe = (z - era * 146_097) as u32;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
        let y = yoe as i64 + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = (if m <= 2 { y + 1 } else { y }) as u16;
        Self {
            year,
            month: m as u8,
            day: d as u8,
            hour: (rem / 3600) as u8,
            minute: ((rem % 3600) / 60) as u8,
            second: (rem % 60) as u8,
            date_format: 2,
        }
    }

    /// Format date according to configurable string pattern (`DD.MM.YY`, `DD.MM.YYYY`, `YYYY-MM-DD`, `MM/DD/YYYY`).
    pub fn format_date(&self, fmt: &str) -> String {
        match fmt {
            "DD.MM.YY" => format!("{:02}.{:02}.{:02}", self.day, self.month, self.year % 100),
            "DD.MM.YYYY" => format!("{:02}.{:02}.{:04}", self.day, self.month, self.year),
            "MM/DD/YYYY" => format!("{:02}/{:02}/{:04}", self.month, self.day, self.year),
            "YYYY-MM-DD" => format!("{:04}-{:02}-{:02}", self.year, self.month, self.day),
            _ => format!("{:02}.{:02}.{:02}", self.day, self.month, self.year % 100),
        }
    }

    pub fn encode_packet(self) -> [u8; 64] {
        let mut pkt = [0u8; 64];
        pkt[0] = CMD_SET_OLEDCLOCK;
        pkt[1] = self.date_format;
        pkt[8] = (self.year >> 8) as u8;
        pkt[9] = (self.year & 0xFF) as u8;
        pkt[10] = self.month.clamp(1, 12);
        pkt[11] = self.day.clamp(1, 31);
        pkt[12] = self.hour.min(23);
        pkt[13] = self.minute.min(59);
        pkt[14] = self.second.min(59);
        pkt
    }
}

/// Host PC / Home Assistant system telemetry displayed on the TFT (`Opcode 0x22`, RAM-only).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct ScreenSystemInfo {
    pub disk_available_gb: u16,
    pub disk_total_gb: u16,
    pub mem_used_gb: u16,
    pub mem_total_gb: u16,
    pub cpu_usage_pct: u8,
    pub cpu_temp_c: u8,
    pub net_up_gb: u16,
    pub net_down_gb: u16,
}

impl ScreenSystemInfo {
    pub fn encode_packet(self) -> [u8; 64] {
        let mut pkt = [0u8; 64];
        pkt[0] = CMD_SET_OLEDOPTION;
        pkt[8..10].copy_from_slice(&self.disk_available_gb.to_le_bytes());
        pkt[10..12].copy_from_slice(&self.disk_total_gb.to_le_bytes());
        pkt[12..14].copy_from_slice(&self.mem_used_gb.to_le_bytes());
        pkt[14..16].copy_from_slice(&self.mem_total_gb.to_le_bytes());
        pkt[16] = self.cpu_usage_pct.min(100);
        pkt[17] = self.cpu_temp_c;
        pkt[18..20].copy_from_slice(&self.net_up_gb.to_le_bytes());
        pkt[20..22].copy_from_slice(&self.net_down_gb.to_le_bytes());
        pkt
    }
}

/// Screen display orientation for custom image and card rendering on the 128×128 TFT.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub enum ScreenOrientation {
    /// Normal upright (0° rotation, standard RGB565 row-major order).
    #[default]
    Normal,
    Rotate90,
    Rotate180,
    Rotate270,
    /// Transpose `(x, y) -> (y, x)` (diagonal reflection).
    Transpose,
}

impl ScreenOrientation {
    pub fn from_name(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "rotate90" | "90" | "cw" => Self::Rotate90,
            "rotate180" | "180" => Self::Rotate180,
            "rotate270" | "270" | "ccw" => Self::Rotate270,
            "transpose" => Self::Transpose,
            _ => Self::Normal,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::Rotate90 => "rotate90",
            Self::Rotate180 => "rotate180",
            Self::Rotate270 => "rotate270",
            Self::Transpose => "transpose",
        }
    }
}

/// Convert an `RGB888` pixel into Big-Endian 16-bit `RGB565` (`[hi, lo]`).
#[inline]
pub const fn rgb888_to_rgb565_be(r: u8, g: u8, b: u8) -> [u8; 2] {
    let r5 = ((r as u16) >> 3) & 0x1F;
    let g6 = ((g as u16) >> 2) & 0x3F;
    let b5 = ((b as u16) >> 3) & 0x1F;
    let packed = (r5 << 11) | (g6 << 5) | b5;
    packed.to_be_bytes()
}

/// Resize and center-crop any `DynamicImage` to `128×128` and encode as a `32,768`-byte Big-Endian `RGB565` buffer,
/// applying `ScreenOrientation::Normal` (standard upright) by default.
pub fn encode_image_to_rgb565(img: &DynamicImage) -> [u8; TFT_RGB565_FRAME_BYTES] {
    encode_image_to_rgb565_oriented(img, ScreenOrientation::Normal)
}

/// Resize and encode `DynamicImage` with configurable orientation.
///
/// Note: GamaKay TK75 HE V2 (`RY5088`, `dev_id = 3138`) firmware uses `"col"` scan order
/// (`x` outer loop `0..128`, `y` inner loop `0..128`, Big-Endian RGB565).
/// Therefore `Normal`, `Rotate90`, `Rotate180`, and `Rotate270` all output in `"col"` scan order
/// after applying the requested rotation, while `Transpose` outputs `"row"` scan order.
pub fn encode_image_to_rgb565_oriented(
    img: &DynamicImage,
    orientation: ScreenOrientation,
) -> [u8; TFT_RGB565_FRAME_BYTES] {
    let (w, h) = img.dimensions();
    let square = if w != h {
        let side = w.min(h);
        img.crop_imm((w - side) / 2, (h - side) / 2, side, side)
    } else {
        img.clone()
    };
    let resized = square
        .resize_exact(TFT_WIDTH, TFT_HEIGHT, FilterType::Lanczos3)
        .to_rgb8();

    let mut out = [0u8; TFT_RGB565_FRAME_BYTES];
    match orientation {
        ScreenOrientation::Normal => {
            let mut idx = 0;
            for x in 0..TFT_WIDTH {
                for y in 0..TFT_HEIGHT {
                    let px = resized.get_pixel(x, y);
                    let [hi, lo] = rgb888_to_rgb565_be(px[0], px[1], px[2]);
                    out[idx * 2] = hi;
                    out[idx * 2 + 1] = lo;
                    idx += 1;
                }
            }
        }
        ScreenOrientation::Transpose => {
            for (idx, px) in resized.pixels().enumerate() {
                let [hi, lo] = rgb888_to_rgb565_be(px[0], px[1], px[2]);
                out[idx * 2] = hi;
                out[idx * 2 + 1] = lo;
            }
        }
        ScreenOrientation::Rotate90 => {
            let rot = image::imageops::rotate90(&resized);
            let mut idx = 0;
            for x in 0..TFT_WIDTH {
                for y in 0..TFT_HEIGHT {
                    let px = rot.get_pixel(x, y);
                    let [hi, lo] = rgb888_to_rgb565_be(px[0], px[1], px[2]);
                    out[idx * 2] = hi;
                    out[idx * 2 + 1] = lo;
                    idx += 1;
                }
            }
        }
        ScreenOrientation::Rotate180 => {
            let rot = image::imageops::rotate180(&resized);
            let mut idx = 0;
            for x in 0..TFT_WIDTH {
                for y in 0..TFT_HEIGHT {
                    let px = rot.get_pixel(x, y);
                    let [hi, lo] = rgb888_to_rgb565_be(px[0], px[1], px[2]);
                    out[idx * 2] = hi;
                    out[idx * 2 + 1] = lo;
                    idx += 1;
                }
            }
        }
        ScreenOrientation::Rotate270 => {
            let rot = image::imageops::rotate270(&resized);
            let mut idx = 0;
            for x in 0..TFT_WIDTH {
                for y in 0..TFT_HEIGHT {
                    let px = rot.get_pixel(x, y);
                    let [hi, lo] = rgb888_to_rgb565_be(px[0], px[1], px[2]);
                    out[idx * 2] = hi;
                    out[idx * 2 + 1] = lo;
                    idx += 1;
                }
            }
        }
    }
    out
}

/// Encode `GET_TFTLCDDATA` (`0xA5`) upload handshake header packet.
pub fn encode_tft_upload_handshake(
    slot: u8,
    current_frame: u8,
    total_frames: u8,
    frame_delay_ticks: u8,
    payload_len: usize,
) -> [u8; 64] {
    let mut pkt = [0u8; 64];
    let len = payload_len as u32;
    let right: u16 = TFT_WIDTH as u16;
    let bottom: u16 = TFT_HEIGHT as u16;

    pkt[0] = CMD_GET_TFTLCDDATA;
    pkt[1] = current_frame;
    pkt[2] = total_frames.max(1);
    pkt[3] = frame_delay_ticks;
    pkt[4] = (len & 0xFF) as u8;
    pkt[5] = ((len >> 8) & 0xFF) as u8;
    pkt[6] = 0;
    pkt[8] = 0; // left lo
    pkt[9] = 0; // top lo
    pkt[10] = (right & 0xFF) as u8;
    pkt[11] = (bottom & 0xFF) as u8;
    pkt[12] = 0;
    pkt[13] = 0;
    pkt[14] = (right >> 8) as u8;
    pkt[15] = (bottom >> 8) as u8;
    pkt[16] = ((len >> 16) & 0xFF) as u8;
    pkt[17] = ((len >> 24) & 0xFF) as u8;
    pkt[18] = slot.min(4);
    pkt
}

/// Encode `SET_TFTLCDDATA` (`0x25`) 56-byte chunk stream packets for a single frame.
pub fn encode_tft_data_chunks(
    current_frame: u8,
    total_frames: u8,
    frame_delay_ticks: u8,
    rgb565_data: &[u8],
) -> Vec<[u8; 64]> {
    let total_chunks = rgb565_data.len().div_ceil(56);
    let mut pkts = Vec::with_capacity(total_chunks);
    for (chunk_idx, slice) in rgb565_data.chunks(56).enumerate() {
        let mut pkt = [0u8; 64];
        pkt[0] = CMD_SET_TFTLCDDATA;
        pkt[1] = current_frame;
        pkt[2] = total_frames.max(1);
        pkt[3] = frame_delay_ticks;
        pkt[4] = (chunk_idx & 0xFF) as u8;
        pkt[5] = ((chunk_idx >> 8) & 0xFF) as u8;
        pkt[6] = slice.len() as u8;
        pkt[8..8 + slice.len()].copy_from_slice(slice);
        pkts.push(pkt);
    }
    pkts
}

mod card;
pub use card::ScreenCard;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rgb565_big_endian_conversion() {
        assert_eq!(rgb888_to_rgb565_be(255, 0, 0), [0xF8, 0x00]);
        assert_eq!(rgb888_to_rgb565_be(0, 255, 0), [0x07, 0xE0]);
        assert_eq!(rgb888_to_rgb565_be(0, 0, 255), [0x00, 0x1F]);
        assert_eq!(rgb888_to_rgb565_be(255, 255, 255), [0xFF, 0xFF]);
    }

    #[test]
    fn test_screen_card_renders_exact_32768_bytes() {
        let card = ScreenCard {
            title: "SOLAR POWER".into(),
            value: "4.2 kW".into(),
            subtitle: "Battery: 88%".into(),
            footer: "homeassistant.local".into(),
            ..ScreenCard::default()
        };
        let frame = card.render_rgb565();
        assert_eq!(frame.len(), 32_768);
        let chunks = encode_tft_data_chunks(0, 1, 10, &frame);
        assert_eq!(chunks.len(), 586); // ceil(32768 / 56) = 586
    }
}
