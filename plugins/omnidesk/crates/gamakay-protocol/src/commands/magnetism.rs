//! Hall-Effect (`RY5088`) Analog Magnetism Engine: Actuation, Rapid Trigger (`RT`),
//! Dynamic Keystroke (`DKS`), Mod-Tap (`MT`), Toggle (`TGL`), `Snap-Tap (SOCD)`,
//! Live Sensor Travel Oscilloscope, and Switch Calibration (`0x65`/`0xE5`, `0x1B`/`0x1C`/`0x1E`).

use serde::{Deserialize, Serialize};

use crate::layout_tk75_iso::{MATRIX_SLOTS, find_key_by_slot};
use crate::transport::{ProtocolError, Result};

pub const CMD_SET_MAGNETISM_REPORT: u8 = 0x1B;
pub const CMD_SET_MAGNETISM_CAL_ZERO: u8 = 0x1C;
pub const CMD_SET_MAGNETISM_CAL_MAX: u8 = 0x1E;
pub const CMD_SET_MULTI_MAGNETISM: u8 = 0x65;
pub const CMD_GET_MULTI_MAGNETISM: u8 = 0xE5;

/// Subcommand IDs for `0x65` / `0xE5` (`et` enum in `29ac6b74.js`).
pub mod subcmd {
    pub const PRESS_TRAVEL: u8 = 0;
    pub const LIFT_TRAVEL: u8 = 1;
    pub const RT_PRESS_TRAVEL: u8 = 2;
    pub const RT_LIFT_TRAVEL: u8 = 3;
    pub const DKS_START_TRAVEL: u8 = 4;
    pub const MT_HOLD_TIME: u8 = 5;
    pub const BOTTOM_DEADZONE: u8 = 6;
    pub const KEY_MODE: u8 = 7;
    pub const DKS_SINGLE_KEY_MODES: u8 = 8;
    pub const SNAP_TAP_PARTNER: u8 = 9;
    pub const DKS_ALL_KEYS_MODES: u8 = 10;
    pub const TOP_DEADZONE: u8 = 251;
    pub const SWITCH_TYPE: u8 = 252;
    pub const LIVE_TRAVEL: u8 = 254;
    pub const LIVE_RAW_FLUX: u8 = 255;
}

/// Compute the firmware travel unit multiplier `M` (`get磁轴行程步进倍数` in `29ac6b74.js`):
/// - `< 0x0300` (`768`): `10` (`0.1 mm` steps)
/// - `0x0300..0x0500` (`768..1280`): `100` (`0.01 mm` steps)
/// - `>= 0x0500` (`1280`, e.g. `V500`–`V506` / `v1.29`): `200` (`0.005 mm` steps!)
pub const fn travel_multiplier(usb_version: u16, rf_version: Option<u16>) -> u16 {
    let v = match rf_version {
        Some(rf) if rf > 0 => rf,
        _ => usb_version,
    };
    if v >= 1280 {
        200
    } else if v >= 768 {
        100
    } else {
        10
    }
}

/// Whether top deadzone (`subcmd 251`) is supported by firmware (`ver >= 0x0400`).
pub const fn supports_top_deadzone(usb_version: u16, rf_version: Option<u16>) -> bool {
    let rf_ok = match rf_version {
        Some(rf) => rf >= 1024,
        None => false,
    };
    rf_ok || usb_version >= 1024
}

/// Per-key analog action mode (`bits 0..6` of `subcmd 7`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyMagnetismMode {
    #[default]
    Normal,
    Dks,
    ModTap,
    ToggleHold,
    ToggleDots,
    SnapTap,
}

impl KeyMagnetismMode {
    pub fn to_byte(self, rapid_trigger: bool) -> u8 {
        let base = match self {
            Self::Normal => 0,
            Self::Dks => 2,
            Self::ModTap => 3,
            Self::ToggleHold => 4,
            Self::ToggleDots => 5,
            Self::SnapTap => 7,
        };
        if rapid_trigger { base | 0x80 } else { base }
    }

    pub fn from_byte(b: u8) -> (Self, bool) {
        let rt = (b & 0x80) != 0;
        let mode = match b & 0x7F {
            2 => Self::Dks,
            3 => Self::ModTap,
            4 => Self::ToggleHold,
            5 => Self::ToggleDots,
            7 => Self::SnapTap,
            _ => Self::Normal,
        };
        (mode, rt)
    }
}

/// Known Hall-Effect magnetic switch profiles supported by TK75 HE V2 (`i6` enum in `index.1cb9815b.js`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SwitchType {
    OutemuDefault,
    MagneticJade,
    MagneticJadePro,
    MagneticJadeGaming,
    MechanicalSwitch,
    PhoenixSilentMagnetic,
    MercuryMagnetic,
    Custom(u8),
}

impl SwitchType {
    pub const fn to_id(self) -> u8 {
        match self {
            Self::OutemuDefault => 0,
            Self::MagneticJade => 1,
            Self::MagneticJadePro => 2,
            Self::MagneticJadeGaming => 3,
            Self::MechanicalSwitch => 7,
            Self::PhoenixSilentMagnetic => 48,
            Self::MercuryMagnetic => 49,
            Self::Custom(id) => id,
        }
    }

    pub const fn from_id(id: u8) -> Self {
        match id {
            0 => Self::OutemuDefault,
            1 => Self::MagneticJade,
            2 => Self::MagneticJadePro,
            3 => Self::MagneticJadeGaming,
            7 => Self::MechanicalSwitch,
            48 => Self::PhoenixSilentMagnetic,
            49 => Self::MercuryMagnetic,
            other => Self::Custom(other),
        }
    }
}

/// Full analog configuration for a single matrix key.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KeyMagnetismConfig {
    pub matrix_slot: u8,
    pub key_id: String,
    pub mode: KeyMagnetismMode,
    pub rapid_trigger: bool,
    /// Actuation press travel in `mm` (`0.1 .. 3.4 mm`, default `2.0 mm`).
    pub actuation_mm: f32,
    /// Release lift travel in `mm` (`0.1 .. 3.4 mm`).
    pub release_mm: f32,
    /// Rapid Trigger press sensitivity in `mm` (`0.005 .. 2.5 mm`).
    pub rt_press_mm: f32,
    /// Rapid Trigger release/lift sensitivity in `mm` (`0.005 .. 2.5 mm`).
    pub rt_lift_mm: f32,
    /// Bottom deadzone in `mm` (`0.0 .. 1.0 mm`, default `0.3 mm`).
    pub bottom_deadzone_mm: f32,
    /// Top deadzone in `mm` (`0.0 .. 1.0 mm`, if `usb_ver >= 0x0400`).
    pub top_deadzone_mm: f32,
    /// DKS dynamic start travel in `mm`.
    pub dks_travel_mm: f32,
    /// 4-stage DKS trigger bitmasks.
    pub dks_triggers: [u8; 4],
    /// Mod-Tap hold duration in `ms` (encoded in `10 ms` units).
    pub mt_time_ms: u16,
    /// Paired Snap-Tap (`SOCD`) partner matrix slot, when `mode == SnapTap`.
    pub snap_partner_slot: Option<u8>,
    /// Magnetic switch calibration curve ID.
    pub switch_type: SwitchType,
}

impl KeyMagnetismConfig {
    pub fn default_for_slot(slot: u8) -> Self {
        let key_id = find_key_by_slot(slot)
            .map(|k| k.id.to_owned())
            .unwrap_or_else(|| format!("Slot{slot}"));
        Self {
            matrix_slot: slot,
            key_id,
            mode: KeyMagnetismMode::Normal,
            rapid_trigger: false,
            actuation_mm: 2.0,
            release_mm: 1.5,
            rt_press_mm: 0.1,
            rt_lift_mm: 0.1,
            bottom_deadzone_mm: 0.2,
            top_deadzone_mm: 0.15,
            dks_travel_mm: 1.5,
            dks_triggers: [0; 4],
            mt_time_ms: 200,
            snap_partner_slot: None,
            switch_type: SwitchType::OutemuDefault,
        }
    }
}

/// Real-time live analog sensor reading for a single key (`subcmd 254` & `255`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct LiveKeySample {
    pub matrix_slot: u8,
    pub key_id: &'static str,
    pub label: &'static str,
    pub travel_mm: f32,
    pub raw_flux: u16,
}

/// Encode a `GET_MULTI_MAGNETISM` (`0xE5`) page request (`page_idx` `0..page_count`).
pub fn encode_get_magnetism_page(sub_op: u8, page_idx: u8) -> [u8; 64] {
    let mut pkt = [0u8; 64];
    pkt[0] = CMD_GET_MULTI_MAGNETISM;
    pkt[1] = sub_op;
    pkt[2] = 1;
    pkt[3] = page_idx;
    pkt
}

/// Decode 4 × 64-byte (`256 bytes`) reply pages into 128 `u16_le` slot values.
pub fn decode_u16_slot_pages(pages: &[[u8; 64]; 4]) -> [u16; MATRIX_SLOTS] {
    let mut out = [0u16; MATRIX_SLOTS];
    for (p_idx, page) in pages.iter().enumerate() {
        for i in 0..32 {
            let slot = p_idx * 32 + i;
            out[slot] = u16::from_le_bytes([page[i * 2], page[i * 2 + 1]]);
        }
    }
    out
}

/// Decode 2 × 64-byte (`128 bytes`) reply pages into 128 `u8` slot values.
pub fn decode_u8_slot_pages(pages: &[[u8; 64]; 2]) -> [u8; MATRIX_SLOTS] {
    let mut out = [0u8; MATRIX_SLOTS];
    out[..64].copy_from_slice(&pages[0]);
    out[64..128].copy_from_slice(&pages[1]);
    out
}

/// Encode a single-key (`pkt[2] = 0`) `SET_MULTI_MAGNETISM` (`0x65`) command (`_sendMagnetismInfoSimpleCMD`).
pub fn encode_set_single_slot_param(
    sub_op: u8,
    matrix_slot: u8,
    is_commit_last: bool,
    payload: &[u8],
) -> Result<[u8; 64]> {
    if usize::from(matrix_slot) >= MATRIX_SLOTS {
        return Err(ProtocolError::InvalidParameter(format!(
            "matrix_slot {matrix_slot} out of range 0..128"
        )));
    }
    if payload.len() > 56 {
        return Err(ProtocolError::InvalidParameter(
            "Single-key magnetism payload exceeds 56 bytes".into(),
        ));
    }
    let mut pkt = [0u8; 64];
    pkt[0] = CMD_SET_MULTI_MAGNETISM;
    pkt[1] = sub_op;
    pkt[2] = 0; // 0 = single-key mode
    pkt[3] = matrix_slot;
    pkt[4] = u8::from(is_commit_last);
    pkt[8..8 + payload.len()].copy_from_slice(payload);
    Ok(pkt)
}

/// Encode the sequence of single-key `0x65` packets needed to configure Rapid Trigger + Actuation
/// + Deadzones + Mode on a single key.
pub fn encode_single_key_magnetism_update(
    cfg: &KeyMagnetismConfig,
    multiplier: u16,
    has_top_deadzone: bool,
) -> Result<Vec<[u8; 64]>> {
    let m = f32::from(multiplier);
    let to_u16 = |mm: f32| -> [u8; 2] { ((mm.max(0.0) * m).round() as u16).to_le_bytes() };

    let mut ops: Vec<(u8, Vec<u8>)> = vec![
        (subcmd::KEY_MODE, vec![cfg.mode.to_byte(cfg.rapid_trigger)]),
        (subcmd::PRESS_TRAVEL, to_u16(cfg.actuation_mm).to_vec()),
        (subcmd::LIFT_TRAVEL, to_u16(cfg.release_mm).to_vec()),
        (
            subcmd::BOTTOM_DEADZONE,
            to_u16(cfg.bottom_deadzone_mm).to_vec(),
        ),
    ];

    if cfg.rapid_trigger {
        ops.push((subcmd::RT_PRESS_TRAVEL, to_u16(cfg.rt_press_mm).to_vec()));
        ops.push((subcmd::RT_LIFT_TRAVEL, to_u16(cfg.rt_lift_mm).to_vec()));
    }
    if cfg.mode == KeyMagnetismMode::Dks {
        ops.push((subcmd::DKS_START_TRAVEL, to_u16(cfg.dks_travel_mm).to_vec()));
        ops.push((subcmd::DKS_SINGLE_KEY_MODES, cfg.dks_triggers.to_vec()));
    }
    if cfg.mode == KeyMagnetismMode::ModTap {
        ops.push((subcmd::MT_HOLD_TIME, vec![(cfg.mt_time_ms / 10) as u8]));
    }
    if cfg.mode == KeyMagnetismMode::SnapTap
        && let Some(partner) = cfg.snap_partner_slot
    {
        ops.push((subcmd::SNAP_TAP_PARTNER, vec![partner]));
    }
    if has_top_deadzone {
        let td = (cfg.top_deadzone_mm.max(0.0) * m).round().clamp(0.0, 255.0) as u8;
        ops.push((subcmd::TOP_DEADZONE, vec![td]));
    }

    let total = ops.len();
    let mut packets = Vec::with_capacity(total);
    for (idx, (sub_op, data)) in ops.into_iter().enumerate() {
        packets.push(encode_set_single_slot_param(
            sub_op,
            cfg.matrix_slot,
            idx + 1 == total,
            &data,
        )?);
    }
    Ok(packets)
}

/// Encode the 4-packet `Snap-Tap (SOCD)` bidirectional key pair setup (`setSnapKeySimple` in `29ac6b74.js`).
pub fn encode_snap_tap_pair(
    slot_a: u8,
    slot_b: u8,
    rapid_trigger_a: bool,
    rapid_trigger_b: bool,
) -> Result<[[u8; 64]; 4]> {
    Ok([
        encode_set_single_slot_param(
            subcmd::KEY_MODE,
            slot_a,
            false,
            &[KeyMagnetismMode::SnapTap.to_byte(rapid_trigger_a)],
        )?,
        encode_set_single_slot_param(
            subcmd::KEY_MODE,
            slot_b,
            false,
            &[KeyMagnetismMode::SnapTap.to_byte(rapid_trigger_b)],
        )?,
        encode_set_single_slot_param(subcmd::SNAP_TAP_PARTNER, slot_a, false, &[slot_b])?,
        encode_set_single_slot_param(subcmd::SNAP_TAP_PARTNER, slot_b, true, &[slot_a])?,
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_travel_multiplier_tiers() {
        assert_eq!(travel_multiplier(0x0200, None), 10);
        assert_eq!(travel_multiplier(0x0400, None), 100);
        assert_eq!(travel_multiplier(0x0506, None), 200); // V506 = 0.005 mm precision
    }

    #[test]
    fn test_single_key_rt_encoding() {
        let mut cfg = KeyMagnetismConfig::default_for_slot(14); // KeyW
        cfg.actuation_mm = 0.4;
        cfg.rapid_trigger = true;
        cfg.rt_press_mm = 0.05;
        cfg.rt_lift_mm = 0.05;

        let pkts = encode_single_key_magnetism_update(&cfg, 200, true).unwrap();
        assert_eq!(pkts[0][0..5], [0x65, 7, 0, 14, 0]);
        assert_eq!(pkts[0][8], 0x80); // Normal + RT flag
        // Actuation 0.4 mm * 200 = 80 (0x0050)
        assert_eq!(pkts[1][1], subcmd::PRESS_TRAVEL);
        assert_eq!(&pkts[1][8..10], &80u16.to_le_bytes());
        // Last packet has commit flag pkt[4] == 1
        assert_eq!(pkts.last().unwrap()[4], 1);
    }
}
