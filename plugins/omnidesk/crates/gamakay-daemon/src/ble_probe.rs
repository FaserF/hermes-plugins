//! Bluetooth Low Energy (`PAN1080` / `YC3123`) GATT Service Inspector for GamaKay TK75 & Akko 5075.
//!
//! Queries Windows BLE enumeration for paired keyboards and reports their
//! GATT services (`0x1812` HID-over-GATT, `0x180F` Battery Service, and vendor UUIDs).

use anyhow::Result;
use serde::Serialize;
use windows::Devices::Bluetooth::BluetoothLEDevice;
use windows::Devices::Bluetooth::GenericAttributeProfile::GattCommunicationStatus;
use windows::Devices::Enumeration::DeviceInformation;
use windows::Storage::Streams::DataReader;

#[derive(Debug, Clone, Serialize)]
pub struct BleDeviceReport {
    pub id: String,
    pub name: String,
    pub is_connected: bool,
    pub battery_pct: Option<u8>,
    pub gatt_services: Vec<String>,
}

/// Enumerate paired BLE peripherals matching GamaKay / TK75 / Akko 5075 and list their GATT UUIDs.
pub fn probe_paired_gamakay_ble() -> Result<Vec<BleDeviceReport>> {
    let selector = BluetoothLEDevice::GetDeviceSelector()?;
    let collection = DeviceInformation::FindAllAsyncAqsFilter(&selector)?.join()?;
    let mut reports = Vec::new();

    for info in &collection {
        let name = info.Name().map(|s| s.to_string_lossy()).unwrap_or_default();
        let name_lower = name.to_ascii_lowercase();
        if !name_lower.contains("tk75")
            && !name_lower.contains("gamakay")
            && !name_lower.contains("ry5088")
            && !name_lower.contains("akko")
            && !name_lower.contains("5075")
        {
            continue;
        }

        let id_hstr = info.Id()?;
        let id = id_hstr.to_string_lossy();
        let mut is_connected = false;
        let mut battery_pct = None;
        let mut gatt_services = Vec::new();

        if let Ok(op) = BluetoothLEDevice::FromIdAsync(&id_hstr)
            && let Ok(ble_dev) = op.join()
        {
            if let Ok(status) = ble_dev.ConnectionStatus() {
                is_connected = status.0 == 1; // BluetoothConnectionStatus::Connected
            }
            if let Ok(gatt_op) = ble_dev.GetGattServicesAsync()
                && let Ok(gatt_res) = gatt_op.join()
                && let Ok(svcs) = gatt_res.Services()
            {
                for svc in &svcs {
                    if let Ok(uuid) = svc.Uuid() {
                        let uuid_str = format!("{uuid:?}");
                        if uuid_str.to_ascii_lowercase().contains("180f") && battery_pct.is_none() {
                            if let Ok(chars_op) = svc.GetCharacteristicsAsync()
                                && let Ok(chars_res) = chars_op.join()
                                && let Ok(chars) = chars_res.Characteristics()
                            {
                                for ch in &chars {
                                    let cuuid = ch.Uuid().map(|u| format!("{u:?}").to_ascii_lowercase()).unwrap_or_default();
                                    if cuuid.contains("2a19")
                                        && let Ok(read_op) = ch.ReadValueAsync()
                                        && let Ok(read_res) = read_op.join()
                                        && read_res.Status().ok() == Some(GattCommunicationStatus::Success)
                                        && let Ok(buf) = read_res.Value()
                                        && buf.Length().unwrap_or(0) >= 1
                                        && let Ok(reader) = DataReader::FromBuffer(&buf)
                                        && let Ok(pct) = reader.ReadByte()
                                    {
                                        battery_pct = Some(pct.min(100));
                                        break;
                                    }
                                }
                            }
                        }
                        gatt_services.push(uuid_str);
                    }
                }
            }
        }

        reports.push(BleDeviceReport {
            id,
            name,
            is_connected,
            battery_pct,
            gatt_services,
        });
    }

    Ok(reports)
}
