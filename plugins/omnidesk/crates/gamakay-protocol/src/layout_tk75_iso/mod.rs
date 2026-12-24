mod keys_part1;
mod keys_part2;
mod keys_part3;
mod keys_part4;

//! Exact ISO-DE 82-key + Rotary Knob matrix & physical geometry for **GamaKay TK75 HE V2 (ISO)**.
//!
//! Extracted 1:1 from `Ry5088_jk_tk75_v6_uk_3m_8k_8k` (`15b6083a.js`) and
//! `keyboard_82_jk_tk75_keymappings_ui_info` (`8a2f3035.js`).

use serde::{Deserialize, Serialize};

/// Canvas dimensions used by the configurator UI (`765 × 299` logical px).
pub const UI_CANVAS_WIDTH: u16 = 765;
pub const UI_CANVAS_HEIGHT: u16 = 299;

/// Physical TK75 HE V2 chassis bounding box in micrometers (`325 mm × 135 mm × 42 mm`)
/// for Windows 11 Dynamic Lighting (`HID LampArray`, Usage Page `0x59`).
pub const CHASSIS_WIDTH_UM: u32 = 325_000;
pub const CHASSIS_HEIGHT_UM: u32 = 135_000;
pub const CHASSIS_DEPTH_UM: u32 = 42_000;

/// Number of matrix slots (`128 × 4 bytes = 512 bytes`).
pub const MATRIX_SLOTS: usize = 128;

/// Number of RGB slots streamed in `Opcode 0x0F` / `0x0C` (`7 × 56 = 392` bytes, `126 × 3 = 378` active).
pub const RGB_STREAM_SLOTS: usize = 126;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyKind {
    Key,
    Knob,
}

/// Complete topological, UI, and 3D physical metadata for a single TK75 HE V2 ISO key or knob action.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct KeyGeometry {
    /// Web / DOM `KeyboardEvent.code` identifier (e.g., `"Escape"`, `"KeyY"`, `"IntlBackslash"`).
    pub id: &'static str,
    /// German ISO-DE keycap legend (e.g., `"Strg"`, `"Z"`, `"Ü"`, `"Ö"`, `"Ä"`, `"< >"`).
    pub label: &'static str,
    /// Matrix slot index (`0..92`) in the 128-slot RY5088 keymatrix and RGB buffer.
    pub matrix_slot: u8,
    /// Standard USB HID Keyboard/Keypad Usage ID (`0x07` page), or `0` for Fn / Consumer knob.
    pub hid_usage: u8,
    /// Factory default 4-byte matrix entry `[b0, b1, b2, b3]`.
    pub default_tuple: [u8; 4],
    /// Physical switch vs. rotary encoder action.
    pub kind: KeyKind,
    /// UI X position on `765 × 299` canvas.
    pub ui_x: u16,
    /// UI Y position on `765 × 299` canvas.
    pub ui_y: u16,
    /// UI key width on `765 × 299` canvas.
    pub ui_w: u16,
    /// UI key height on `765 × 299` canvas.
    pub ui_h: u16,
    /// Physical X center in micrometers from top-left origin (`LampArray`).
    pub x_um: u32,
    /// Physical Y center in micrometers from top-left origin (`LampArray`).
    pub y_um: u32,
    /// Physical Z height in micrometers (`LampArray`).
    pub z_um: u32,
}

pub const DEFAULT_MATRIX: [u8; 512] = [
    0, 0, 41, 0, 0, 0, 53, 0, 0, 0, 43, 0, 0, 0, 57, 0, 0, 0, 225, 0, 0, 0, 224, 0, 0, 0, 58, 0, 0,
    0, 30, 0, 0, 0, 20, 0, 0, 0, 4, 0, 0, 0, 100, 0, 0, 0, 227, 0, 0, 0, 59, 0, 0, 0, 31, 0, 0, 0,
    26, 0, 0, 0, 22, 0, 0, 0, 29, 0, 0, 0, 226, 0, 0, 0, 60, 0, 0, 0, 32, 0, 0, 0, 8, 0, 0, 0, 7,
    0, 0, 0, 27, 0, 0, 0, 0, 0, 0, 0, 61, 0, 0, 0, 33, 0, 0, 0, 21, 0, 0, 0, 9, 0, 0, 0, 6, 0, 0,
    0, 0, 0, 0, 0, 62, 0, 0, 0, 34, 0, 0, 0, 23, 0, 0, 0, 10, 0, 0, 0, 25, 0, 0, 0, 0, 0, 0, 0, 63,
    0, 0, 0, 35, 0, 0, 0, 28, 0, 0, 0, 11, 0, 0, 0, 5, 0, 0, 0, 44, 0, 0, 0, 64, 0, 0, 0, 36, 0, 0,
    0, 24, 0, 0, 0, 13, 0, 0, 0, 17, 0, 0, 0, 0, 0, 0, 0, 65, 0, 0, 0, 37, 0, 0, 0, 12, 0, 0, 0,
    14, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, 66, 0, 0, 0, 38, 0, 0, 0, 18, 0, 0, 0, 15, 0, 0, 0, 54,
    0, 0, 0, 230, 0, 0, 0, 67, 0, 0, 0, 39, 0, 0, 0, 19, 0, 0, 0, 51, 0, 0, 0, 55, 0, 10, 1, 0, 0,
    0, 0, 68, 0, 0, 0, 45, 0, 0, 0, 47, 0, 0, 0, 52, 0, 0, 0, 56, 0, 0, 0, 228, 0, 0, 0, 69, 0, 0,
    0, 46, 0, 0, 0, 48, 0, 0, 0, 50, 0, 0, 0, 229, 0, 0, 0, 80, 0, 0, 0, 76, 0, 0, 0, 42, 0, 0, 0,
    0, 0, 0, 0, 40, 0, 0, 0, 82, 0, 0, 0, 81, 0, 0, 0, 0, 0, 0, 0, 74, 0, 0, 0, 75, 0, 0, 0, 78, 0,
    0, 0, 0, 0, 0, 0, 79, 0, 3, 0, 234, 0, 3, 0, 233, 0, 3, 0, 205, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 19, 1, 0, 0, 19, 1, 1, 0, 19, 1, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0,
];

pub const DEFAULT_FN_MATRIX: [u8; 512] = [
    10, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 131, 1, 14, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 3, 0, 0, 3, 0, 234, 0, 14, 0, 1, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 8, 0, 4, 0, 0, 0, 0, 0, 3, 0, 233, 0, 14, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 4,
    1, 0, 0, 0, 0, 3, 0, 226, 0, 14, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 4, 2, 0, 0, 0, 0, 3, 0,
    182, 0, 14, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 181, 0, 0, 0, 0, 0,
    0, 0, 70, 0, 0, 0, 72, 0, 0, 0, 0, 0, 10, 8, 0, 0, 3, 0, 205, 0, 0, 0, 0, 0, 0, 0, 71, 0, 0, 0,
    73, 0, 0, 0, 77, 0, 0, 0, 0, 0, 3, 0, 183, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 3, 0, 138, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 35,
    2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 148, 1, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 146, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 13, 3, 2, 0, 19, 2, 0, 0, 13, 5, 1, 0, 10, 12, 0, 0, 13, 1, 0, 0, 13, 2, 1, 0, 13, 2,
    2, 0, 0, 0, 0, 0, 10, 24, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 3, 1, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 19, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 19, 3, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

pub const DEFAULT_FN_MAC_MATRIX: [u8; 512] = [
    10, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 112, 0, 14, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 111, 0, 14, 0, 1, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 8, 0, 4, 0, 0, 0, 0, 0, 3, 0, 159, 2, 14, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 4, 1,
    0, 0, 0, 0, 3, 0, 160, 2, 14, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 4, 2, 0, 0, 0, 0, 18, 0,
    227, 44, 14, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 227, 225, 32, 0, 0, 0,
    0, 0, 0, 70, 0, 0, 0, 72, 0, 0, 0, 0, 0, 10, 8, 0, 0, 3, 0, 182, 0, 0, 0, 0, 0, 0, 0, 71, 0, 0,
    0, 73, 0, 0, 0, 77, 0, 0, 0, 0, 0, 3, 0, 205, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 3, 0, 181, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0,
    226, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 234, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 233, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 13, 3, 2, 0, 19, 2, 0, 0, 13, 5, 1, 0, 10, 12, 0, 0, 13, 1, 0, 0, 13, 2, 1, 0,
    13, 2, 2, 0, 0, 0, 0, 0, 10, 24, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 13, 3, 1, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 19, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 19,
    3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

/// All 82 physical ISO-DE Hall-Effect keys (`matrix_slot` `0..=89`) plus 3 Rotary Knob actions (`90..=92`).

/// Combine the four key-geometry table slices into the full 85-entry array at compile time.
const fn merge_keys() -> [KeyGeometry; 85] {
    let mut out = [keys_part1::KEYS_PART1[0]; 85];
    let mut pos = 0;
    let mut i = 0;
    while i < keys_part1::KEYS_PART1.len() { out[pos] = keys_part1::KEYS_PART1[i]; pos += 1; i += 1; }
    i = 0;
    while i < keys_part2::KEYS_PART2.len() { out[pos] = keys_part2::KEYS_PART2[i]; pos += 1; i += 1; }
    i = 0;
    while i < keys_part3::KEYS_PART3.len() { out[pos] = keys_part3::KEYS_PART3[i]; pos += 1; i += 1; }
    i = 0;
    while i < keys_part4::KEYS_PART4.len() { out[pos] = keys_part4::KEYS_PART4[i]; pos += 1; i += 1; }
    out
}

/// All 82 physical ISO-DE Hall-Effect keys (`matrix_slot` `0..=89`) plus 3 Rotary Knob actions (`90..=92`).
pub const TK75_ISO_KEYS: [KeyGeometry; 85] = merge_keys();

/// Look up a TK75 HE V2 ISO key definition by its matrix slot (`0..127`).
pub fn find_key_by_slot(slot: u8) -> Option<&'static KeyGeometry> {
    TK75_ISO_KEYS.iter().find(|k| k.matrix_slot == slot)
}

/// Look up a TK75 HE V2 ISO key definition by case-insensitive `id` (e.g. `"KeyW"`, `"Escape"`) or German `label`.
pub fn find_key_by_id(query: &str) -> Option<&'static KeyGeometry> {
    let q = query.trim();
    TK75_ISO_KEYS.iter().find(|k| {
        k.id.eq_ignore_ascii_case(q)
            || k.label.eq_ignore_ascii_case(q)
            || (q.len() == 1
                && k.id
                    .strip_prefix("Key")
                    .is_some_and(|s| s.eq_ignore_ascii_case(q)))
    })
}

/// Iterator over the 82 physical RGB-lit Hall-Effect switch keys (excluding the 3 virtual knob actions).
pub fn physical_led_keys() -> impl Iterator<Item = &'static KeyGeometry> {
    TK75_ISO_KEYS.iter().filter(|k| k.kind == KeyKind::Key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_iso_de_82_keys_and_knob_integrity() {
        assert_eq!(TK75_ISO_KEYS.len(), 85);
        assert_eq!(physical_led_keys().count(), 82);
        // Verify ISO-DE specific keys exist at exact slots
        let intl_backslash = find_key_by_id("IntlBackslash").unwrap();
        assert_eq!(intl_backslash.matrix_slot, 10);
        assert_eq!(intl_backslash.hid_usage, 100);

        let intl_ro = find_key_by_id("IntlRo").unwrap();
        assert_eq!(intl_ro.matrix_slot, 75);
        assert_eq!(intl_ro.hid_usage, 50);

        let enter = find_key_by_id("Enter").unwrap();
        assert_eq!(enter.matrix_slot, 81);
        assert_eq!(enter.hid_usage, 40);

        // German QWERTZ swap: physical KeyY has label "Z", physical KeyZ has label "Y"
        assert_eq!(find_key_by_id("KeyY").unwrap().label, "Z");
        assert_eq!(find_key_by_id("KeyZ").unwrap().label, "Y");
    }
}
