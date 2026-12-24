//! Universal GamaKay Device Catalog, Model Registry & Hardware Capabilities.
//!
//! # Compatibility Notice
//! - **Verified on Physical Hardware:** **GamaKay TK75 HE V2 (ISO-DE)** (`VID 0x3151`, `PID 0x5030`, `dev_id: 3138`).
//! - **Architecturally Supported:** All GamaKay keyboards powered by RongYuan / Yichip MCUs
//!   (`RY5088`, `RY6609`, `AT32F405`, `PAN1086`, `YC3123`) sharing the 64-byte HID Feature Report
//!   framing (`Usage Page 0xFFFF`, `Usage 0x0002`).

use serde::{Deserialize, Serialize};

/// Enumeration of all known GamaKay keyboard models and hardware families.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GamakayModel {
    /// GamaKay TK75 HE V2 (75% ISO-DE / ANSI, Hall Effect, TFT screen, 8000 Hz, AT32F405).
    /// **Verified on physical test hardware.**
    Tk75HeV2,
    /// GamaKay TK75 HE (75% Hall Effect, RY5088).
    Tk75He,
    /// GamaKay TK75 TMR (75% TMR Magnetic Switch).
    Tk75Tmr,
    /// GamaKay TK75 V7 (75% Tri-Mode Mechanical).
    Tk75V7,
    /// GamaKay LK75 (75% Mechanical with 128×128 TFT LCD screen).
    Lk75,
    /// GamaKay NS68 (68-key 65% Compact Hall Effect / Mechanical).
    Ns68,
    /// GamaKay NS75 (75% Gasket Mount).
    Ns75,
    /// GamaKay TK84 / TK84-V1 (84-key 75% Compact).
    Tk84,
    /// GamaKay TK101 (101/104-key Full Size).
    Tk101,
    /// GamaKay K61 / MK61 / CK61 (60% Compact).
    K61,
    /// GamaKay K87 / MK87 (87-key TKL).
    K87,
    /// Akko 5075B Plus / 5075 ISO-DE (75% Tri-Mode Mechanical with Rotary Knob & Side RGB, RongYuan `0x3151`).
    Akko5075,
    /// Cooler Master CM Storm QuickFire Rapid-i (ISO-DE 88-key TKL, Monochrome White LEDs, `0x2516:0x0020`).
    CmStormRapidI,
    /// Universal Fallback for any unlisted RongYuan RY5088 / RY6609 keyboard.
    GenericRy5088,
}

impl GamakayModel {
    /// Human-readable model title.
    pub const fn display_name(self) -> &'static str {
        match self {
            Self::Tk75HeV2 => "GamaKay TK75 HE V2",
            Self::Tk75He => "GamaKay TK75 HE",
            Self::Tk75Tmr => "GamaKay TK75 TMR",
            Self::Tk75V7 => "GamaKay TK75 V7",
            Self::Lk75 => "GamaKay LK75",
            Self::Ns68 => "GamaKay NS68",
            Self::Ns75 => "GamaKay NS75",
            Self::Tk84 => "GamaKay TK84",
            Self::Tk101 => "GamaKay TK101",
            Self::K61 => "GamaKay K61",
            Self::K87 => "GamaKay K87",
            Self::Akko5075 => "Akko 5075 (ISO-DE)",
            Self::CmStormRapidI => "CM Storm QuickFire Rapid-i (ISO-DE)",
            Self::GenericRy5088 => "GamaKay RY5088 (Universal)",
        }
    }

    /// Whether this specific model has been verified on physical hardware in this project.
    pub const fn is_hardware_verified(self) -> bool {
        matches!(self, Self::Tk75HeV2 | Self::Akko5075 | Self::CmStormRapidI)
    }

    /// Return static feature capabilities for this model.
    pub const fn capabilities(self) -> DeviceCapabilities {
        match self {
            Self::Tk75HeV2 => DeviceCapabilities {
                model: Self::Tk75HeV2,
                display_name: "GamaKay TK75 HE V2 (ISO-DE)",
                total_slots: 85,
                has_hall_effect: true,
                has_screen: true,
                has_side_led: true,
                has_rotary_knob: true,
                max_polling_hz: 8000,
                default_pid: 0x5030,
                hardware_tested: true,
                mcu_family: "AT32F405 (RY5088 High-Speed 8K)",
            },
            Self::Tk75He => DeviceCapabilities {
                model: Self::Tk75He,
                display_name: "GamaKay TK75 HE",
                total_slots: 82,
                has_hall_effect: true,
                has_screen: false,
                has_side_led: true,
                has_rotary_knob: true,
                max_polling_hz: 8000,
                default_pid: 0x502C,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::Tk75Tmr => DeviceCapabilities {
                model: Self::Tk75Tmr,
                display_name: "GamaKay TK75 TMR",
                total_slots: 82,
                has_hall_effect: true,
                has_screen: false,
                has_side_led: true,
                has_rotary_knob: true,
                max_polling_hz: 8000,
                default_pid: 0x5033,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::Tk75V7 => DeviceCapabilities {
                model: Self::Tk75V7,
                display_name: "GamaKay TK75 V7",
                total_slots: 82,
                has_hall_effect: false,
                has_screen: false,
                has_side_led: true,
                has_rotary_knob: true,
                max_polling_hz: 1000,
                default_pid: 0x502D,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::Lk75 => DeviceCapabilities {
                model: Self::Lk75,
                display_name: "GamaKay LK75",
                total_slots: 82,
                has_hall_effect: false,
                has_screen: true,
                has_side_led: false,
                has_rotary_knob: true,
                max_polling_hz: 1000,
                default_pid: 0x502E,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::Ns68 => DeviceCapabilities {
                model: Self::Ns68,
                display_name: "GamaKay NS68",
                total_slots: 68,
                has_hall_effect: true,
                has_screen: false,
                has_side_led: false,
                has_rotary_knob: false,
                max_polling_hz: 8000,
                default_pid: 0x502F,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::Ns75 => DeviceCapabilities {
                model: Self::Ns75,
                display_name: "GamaKay NS75",
                total_slots: 82,
                has_hall_effect: false,
                has_screen: false,
                has_side_led: true,
                has_rotary_knob: true,
                max_polling_hz: 1000,
                default_pid: 0x5041,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::Tk84 => DeviceCapabilities {
                model: Self::Tk84,
                display_name: "GamaKay TK84",
                total_slots: 84,
                has_hall_effect: false,
                has_screen: false,
                has_side_led: true,
                has_rotary_knob: false,
                max_polling_hz: 1000,
                default_pid: 0x5042,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::Tk101 => DeviceCapabilities {
                model: Self::Tk101,
                display_name: "GamaKay TK101",
                total_slots: 104,
                has_hall_effect: false,
                has_screen: false,
                has_side_led: false,
                has_rotary_knob: false,
                max_polling_hz: 1000,
                default_pid: 0x5043,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::K61 => DeviceCapabilities {
                model: Self::K61,
                display_name: "GamaKay K61 / MK61",
                total_slots: 61,
                has_hall_effect: false,
                has_screen: false,
                has_side_led: false,
                has_rotary_knob: false,
                max_polling_hz: 1000,
                default_pid: 0x5044,
                hardware_tested: false,
                mcu_family: "RY5088 / YC3123",
            },
            Self::K87 => DeviceCapabilities {
                model: Self::K87,
                display_name: "GamaKay K87",
                total_slots: 87,
                has_hall_effect: false,
                has_screen: false,
                has_side_led: true,
                has_rotary_knob: false,
                max_polling_hz: 1000,
                default_pid: 0x5045,
                hardware_tested: false,
                mcu_family: "RY5088",
            },
            Self::Akko5075 => DeviceCapabilities {
                model: Self::Akko5075,
                display_name: "Akko 5075 (ISO-DE)",
                total_slots: 83,
                has_hall_effect: false,
                has_screen: false,
                has_side_led: true,
                has_rotary_knob: true,
                max_polling_hz: 1000,
                default_pid: 0x4011,
                hardware_tested: true,
                mcu_family: "RongYuan / Yichip (0x3151 Tri-Mode)",
            },
            Self::CmStormRapidI => DeviceCapabilities {
                model: Self::CmStormRapidI,
                display_name: "CM Storm QuickFire Rapid-i (ISO-DE)",
                total_slots: 88,
                has_hall_effect: false,
                has_screen: false,
                has_side_led: false,
                has_rotary_knob: false,
                max_polling_hz: 1000,
                default_pid: 0x0020,
                hardware_tested: true,
                mcu_family: "Holtek HT32F165x ARM Cortex-M3",
            },
            Self::GenericRy5088 => DeviceCapabilities {
                model: Self::GenericRy5088,
                display_name: "GamaKay Universal RY5088",
                total_slots: 128,
                has_hall_effect: true,
                has_screen: true,
                has_side_led: true,
                has_rotary_knob: true,
                max_polling_hz: 8000,
                default_pid: 0x5030,
                hardware_tested: false,
                mcu_family: "RY5088 Architecture",
            },
        }
    }
}

/// Static capabilities descriptor for a GamaKay keyboard device.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceCapabilities {
    pub model: GamakayModel,
    pub display_name: &'static str,
    pub total_slots: usize,
    pub has_hall_effect: bool,
    pub has_screen: bool,
    pub has_side_led: bool,
    pub has_rotary_knob: bool,
    pub max_polling_hz: u16,
    pub default_pid: u16,
    pub hardware_tested: bool,
    pub mcu_family: &'static str,
}

/// Device registry for resolving hardware identity tuples `(vid, pid, dev_id)` to device capabilities.
pub struct DeviceRegistry;

impl DeviceRegistry {
    /// Resolve a model from USB `(vid, pid, dev_id)`.
    pub fn resolve(vid: u16, pid: u16, dev_id: u32) -> GamakayModel {
        // Explicit dev_id check
        match dev_id {
            3138 => return GamakayModel::Tk75HeV2,
            3088 | 3120 => return GamakayModel::Tk75He,
            3140 => return GamakayModel::Tk75Tmr,
            3110 => return GamakayModel::Lk75,
            3090 => return GamakayModel::Ns68,
            _ => {}
        }

        // Cooler Master VID
        if vid == 0x2516 && pid == 0x0020 {
            return GamakayModel::CmStormRapidI;
        }

        // PID check on GamaKay / Akko / RongYuan VID
        if vid == 0x3151 || vid == 0x347A || vid == 0x374A {
            match pid {
                0x4011 | 0x4013 | 0x4015 | 0x5002 => GamakayModel::Akko5075,
                0x5030 => GamakayModel::Tk75HeV2,
                0x502C => GamakayModel::Tk75He,
                0x5033 => GamakayModel::Tk75Tmr,
                0x502D => GamakayModel::Tk75V7,
                0x502E => GamakayModel::Lk75,
                0x502F => GamakayModel::Ns68,
                0x5041 => GamakayModel::Ns75,
                0x5042 => GamakayModel::Tk84,
                0x5043 => GamakayModel::Tk101,
                0x5044 => GamakayModel::K61,
                0x5045 => GamakayModel::K87,
                _ => GamakayModel::GenericRy5088,
            }
        } else {
            GamakayModel::GenericRy5088
        }
    }

    /// Return all supported models in the catalog.
    pub fn all_models() -> &'static [GamakayModel] {
        &[
            GamakayModel::Tk75HeV2,
            GamakayModel::Akko5075,
            GamakayModel::CmStormRapidI,
            GamakayModel::Tk75He,
            GamakayModel::Tk75Tmr,
            GamakayModel::Tk75V7,
            GamakayModel::Lk75,
            GamakayModel::Ns68,
            GamakayModel::Ns75,
            GamakayModel::Tk84,
            GamakayModel::Tk101,
            GamakayModel::K61,
            GamakayModel::K87,
            GamakayModel::GenericRy5088,
        ]
    }
}
