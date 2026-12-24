//! Cooler Master CM Storm QuickFire Rapid-i (`VID 0x2516`, `PID 0x0020`) HID support.
//!
//! Hardware notes (verified on physical ISO-DE unit, `REV_0122`):
//! - MCU: Holtek `HT32F165x` ARM Cortex-M3
//! - Backlight: Per-key monochrome white LEDs (ActivLite onboard effects)
//! - USB Interfaces:
//!   - `MI_00`: Boot Keyboard (`0x0001:0x0006`)
//!   - `MI_01`: Vendor HID (`0xFF00:0x0001`)
//!   - `MI_02`: System Control (`0x0001:0x0080`), Consumer Control (`0x000C:0x0001`), NKRO (`0x0001:0x0006`)

use hidapi::{HidApi, HidDevice};
use serde::{Deserialize, Serialize};
use tracing::debug;

use crate::transport::{ProtocolError, Result};

/// Cooler Master Technology Inc. USB Vendor ID.
pub const COOLERMASTER_VID: u16 = 0x2516;

/// CM Storm QuickFire Rapid-i USB Product ID.
pub const RAPID_I_PID: u16 = 0x0020;

/// Vendor-defined HID Usage Page on `MI_01`.
pub const RAPID_I_VENDOR_USAGE_PAGE: u16 = 0xFF00;

/// Vendor-defined HID Usage on `MI_01`.
pub const RAPID_I_VENDOR_USAGE: u16 = 0x0001;

/// Hardware identity and firmware revision for a connected CM Storm QuickFire Rapid-i.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RapidIIdentity {
    pub vid: u16,
    pub pid: u16,
    pub release_number: u16,
    pub firmware_version: String,
    pub product_string: String,
    pub interface_path: String,
    pub vendor_hid_available: bool,
    pub is_online: bool,
}

/// Result of a non-destructive read-only probe of `MI_01` (`0xFF00:0x0001`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RapidIVendorProbe {
    pub feature_report_len: Option<usize>,
    pub feature_report_hex: Option<String>,
    pub input_report_len: Option<usize>,
}

/// Non-destructive HID driver handle for the CM Storm QuickFire Rapid-i.
pub struct CoolerMasterRapidI {
    vendor_dev: Option<HidDevice>,
    identity: RapidIIdentity,
}

impl CoolerMasterRapidI {
    /// Discover and open a connected CM Storm QuickFire Rapid-i (`0x2516:0x0020`).
    pub fn open() -> Result<Self> {
        let api = HidApi::new()?;
        let mut any_match = None;
        let mut vendor_info = None;

        for info in api.device_list() {
            if info.vendor_id() == COOLERMASTER_VID && info.product_id() == RAPID_I_PID {
                if any_match.is_none() {
                    any_match = Some(info);
                }
                if info.usage_page() == RAPID_I_VENDOR_USAGE_PAGE
                    && info.usage() == RAPID_I_VENDOR_USAGE
                {
                    vendor_info = Some(info);
                    break;
                }
            }
        }

        let primary = vendor_info
            .or(any_match)
            .ok_or(ProtocolError::DeviceNotFound)?;

        let release_number = primary.release_number();
        let major = (release_number >> 8) & 0xFF;
        let minor = release_number & 0xFF;
        let firmware_version = format!("v{major}.{minor:02X}");
        let product_string = primary
            .product_string()
            .unwrap_or("CM Storm QuickFire Rapid-i")
            .to_string();
        let interface_path = primary.path().to_string_lossy().into_owned();

        let vendor_dev = vendor_info.and_then(|info| info.open_device(&api).ok());
        let vendor_hid_available = vendor_dev.is_some();

        debug!(
            vid = format!("0x{COOLERMASTER_VID:04X}"),
            pid = format!("0x{RAPID_I_PID:04X}"),
            %firmware_version,
            vendor_hid_available,
            "Opened CM Storm QuickFire Rapid-i"
        );

        Ok(Self {
            vendor_dev,
            identity: RapidIIdentity {
                vid: COOLERMASTER_VID,
                pid: RAPID_I_PID,
                release_number,
                firmware_version,
                product_string,
                interface_path,
                vendor_hid_available,
                is_online: true,
            },
        })
    }

    pub fn identity(&self) -> &RapidIIdentity {
        &self.identity
    }

    /// Check whether `0x2516:0x0020` is still enumerated on the USB bus.
    pub fn is_present() -> bool {
        HidApi::new()
            .map(|api| {
                api.device_list()
                    .any(|d| d.vendor_id() == COOLERMASTER_VID && d.product_id() == RAPID_I_PID)
            })
            .unwrap_or(false)
    }

    /// Read-only probe of `MI_01` (`0xFF00:0x0001`) feature & input reports without sending any write/flash commands.
    pub fn probe_vendor_interface(&self) -> RapidIVendorProbe {
        let Some(ref dev) = self.vendor_dev else {
            return RapidIVendorProbe {
                feature_report_len: None,
                feature_report_hex: None,
                input_report_len: None,
            };
        };

        let mut feat = [0u8; 65];
        feat[0] = 0x00;
        let (feature_report_len, feature_report_hex) = match dev.get_feature_report(&mut feat) {
            Ok(n) if n > 0 => {
                let hex = feat[..n.min(16)]
                    .iter()
                    .map(|b| format!("{b:02X}"))
                    .collect::<Vec<_>>()
                    .join(" ");
                (Some(n), Some(hex))
            }
            _ => (None, None),
        };

        let mut inp = [0u8; 65];
        let input_report_len = match dev.read_timeout(&mut inp, 20) {
            Ok(n) if n > 0 => Some(n),
            _ => None,
        };

        RapidIVendorProbe {
            feature_report_len,
            feature_report_hex,
            input_report_len,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rapid_i_constants_match_usb_ids() {
        assert_eq!(COOLERMASTER_VID, 0x2516);
        assert_eq!(RAPID_I_PID, 0x0020);
        assert_eq!(RAPID_I_VENDOR_USAGE_PAGE, 0xFF00);
        assert_eq!(RAPID_I_VENDOR_USAGE, 0x0001);
    }
}
