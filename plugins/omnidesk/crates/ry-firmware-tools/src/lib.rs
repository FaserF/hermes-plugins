//! RongYuan (`RY5088` / `ry_upgrade.exe`) `resources/x1` firmware container codec,
//! `AT32F405` Cortex-M4F Flash partition analyzer, and bootloader-safe binary patcher.

use std::collections::BTreeMap;
use std::io::{Cursor, Read};

use anyhow::{Context, Result, bail, ensure};
use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use rand::RngExt;
use serde::{Deserialize, Serialize};

/// Bootloader Flash start (`AT32F405` internal Flash base).
pub const FLASH_BASE: u32 = 0x0800_0000;
/// Size of the protected USB HID IAP Bootloader (`20 KiB`: `0x08000000..0x08004FFF`).
pub const BOOTLOADER_SIZE: usize = 0x5000;
/// Offset of the 512-byte RongYuan application tag header (`0x08005000..0x080051FF`).
pub const APP_HEADER_OFFSET: usize = 0x5000;
/// Offset of the Application Cortex-M4 Vector Table (`0x08005200`).
pub const APP_VECTOR_OFFSET: usize = 0x5200;
/// Exact 16-byte ASCII tag checked by the `0x08000000` bootloader before booting the app.
pub const APP_MAGIC_TAG: &[u8; 16] = b"AT32F405 8KMKB  ";
/// Number of obfuscation padding bytes inserted at `[1..203]` and `[len-203..len-1]` in `resources/x1`.
pub const X1_OBFUSCATION_PAD_LEN: usize = 202;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ContainerFormat {
    RawBinary,
    RongYuanX1,
    OfficialUpgradeZip,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VectorTableSummary {
    pub flash_address: String,
    pub initial_sp: String,
    pub reset_handler: String,
    pub nmi_handler: String,
    pub hard_fault_handler: String,
    pub svcall_handler: String,
    pub pendsv_handler: String,
    pub systick_handler: String,
    pub sp_valid_sram: bool,
    pub reset_valid_thumb: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SafetyAudit {
    pub has_bootloader_region: bool,
    pub app_magic_tag: String,
    pub app_magic_valid: bool,
    pub app_vectors_valid: bool,
    pub bootloader_safe_extractable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FirmwareInspectionReport {
    pub source_format: ContainerFormat,
    pub raw_size_bytes: usize,
    pub app_partition_bytes: usize,
    pub crc32_full: String,
    pub crc32_bootloader: Option<String>,
    pub crc32_app_partition: String,
    pub bootloader_vectors: Option<VectorTableSummary>,
    pub app_vectors: VectorTableSummary,
    pub bootloader_usb_vid_pid: Option<String>,
    pub app_usb_vid_pid: Option<String>,
    pub app_usb_bcd_version: Option<String>,
    pub dev_id_3138_refs: usize,
    pub peripherals_detected: BTreeMap<String, usize>,
    pub safety: SafetyAudit,
}

/// Decrypt a RongYuan `resources/x1` buffer (`[deflate[0]] + [202 junk] + deflate[1..n-1] + [202 junk] + [deflate[n-1]]`).
pub fn decrypt_x1_bytes(x1: &[u8]) -> Result<Vec<u8>> {
    let min_len = X1_OBFUSCATION_PAD_LEN * 2 + 4;
    ensure!(
        x1.len() >= min_len,
        "x1 buffer too small ({} bytes < {} minimum)",
        x1.len(),
        min_len
    );

    let mut stripped = Vec::with_capacity(x1.len() - X1_OBFUSCATION_PAD_LEN * 2);
    stripped.push(x1[0]);
    stripped
        .extend_from_slice(&x1[1 + X1_OBFUSCATION_PAD_LEN..x1.len() - 1 - X1_OBFUSCATION_PAD_LEN]);
    stripped.push(x1[x1.len() - 1]);

    let mut decoder = DeflateDecoder::new(Cursor::new(stripped));
    let mut out = Vec::with_capacity(140 * 1024);
    decoder
        .read_to_end(&mut out)
        .context("Failed to raw-inflate stripped x1 stream")?;
    Ok(out)
}

/// Pack a raw `AT32F405` firmware binary back into a RongYuan `resources/x1` container.
pub fn pack_x1_bytes(raw_fw: &[u8], deterministic_pad: Option<u8>) -> Result<Vec<u8>> {
    ensure!(!raw_fw.is_empty(), "Cannot pack empty firmware image");

    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::best());
    std::io::Write::write_all(&mut encoder, raw_fw)?;
    let deflated = encoder.finish()?;
    ensure!(
        deflated.len() >= 2,
        "Deflated stream unexpectedly short ({} bytes)",
        deflated.len()
    );

    let mut head_pad = [0u8; X1_OBFUSCATION_PAD_LEN];
    let mut tail_pad = [0u8; X1_OBFUSCATION_PAD_LEN];
    if let Some(fill) = deterministic_pad {
        head_pad.fill(fill);
        tail_pad.fill(fill ^ 0x5A);
    } else {
        let mut rng = rand::rng();
        rng.fill(&mut head_pad);
        rng.fill(&mut tail_pad);
    }

    let mut x1 = Vec::with_capacity(deflated.len() + X1_OBFUSCATION_PAD_LEN * 2);
    x1.push(deflated[0]);
    x1.extend_from_slice(&head_pad);
    x1.extend_from_slice(&deflated[1..deflated.len() - 1]);
    x1.extend_from_slice(&tail_pad);
    x1.push(deflated[deflated.len() - 1]);
    Ok(x1)
}

/// Load a firmware image automatically from a `.bin` file, `resources/x1` file, or official `.zip` archive.
pub fn load_any_firmware_bytes(input_bytes: &[u8]) -> Result<(ContainerFormat, Vec<u8>)> {
    // 1. Check ZIP magic `PK\x03\x04`
    if input_bytes.starts_with(b"PK\x03\x04") {
        let mut archive = zip::ZipArchive::new(Cursor::new(input_bytes))
            .context("Failed to open official firmware ZIP archive")?;
        for idx in 0..archive.len() {
            let mut entry = archive.by_index(idx)?;
            let entry_name = entry
                .name()
                .map_err(|e| anyhow::anyhow!("ZIP entry error: {e}"))?;
            let name = entry_name.replace('\\', "/");
            if name.ends_with("/resources/x1") || name == "resources/x1" {
                let mut x1_buf = Vec::new();
                entry.read_to_end(&mut x1_buf)?;
                let raw = decrypt_x1_bytes(&x1_buf)?;
                return Ok((ContainerFormat::OfficialUpgradeZip, raw));
            }
        }
        bail!("ZIP archive does not contain a `resources/x1` firmware payload");
    }

    // 2. Check if already a decrypted raw AT32F405 image:
    //    Either full image (`0x5000` has `"AT32F405"`) or app-only partition (`0x0000` has `"AT32F405"`).
    if (input_bytes.len() > APP_VECTOR_OFFSET + 64
        && &input_bytes[APP_HEADER_OFFSET..APP_HEADER_OFFSET + 8] == b"AT32F405")
        || (input_bytes.len() > 0x240 && &input_bytes[0..8] == b"AT32F405")
    {
        return Ok((ContainerFormat::RawBinary, input_bytes.to_vec()));
    }

    // 3. Otherwise treat as obfuscated RongYuan `x1` container
    let raw = decrypt_x1_bytes(input_bytes)?;
    Ok((ContainerFormat::RongYuanX1, raw))
}

fn read_u32_le(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

fn parse_vector_table(
    buf: &[u8],
    off: usize,
    flash_addr: u32,
    min_code: u32,
    max_code: u32,
) -> VectorTableSummary {
    let sp = read_u32_le(buf, off);
    let reset = read_u32_le(buf, off + 4);
    let nmi = read_u32_le(buf, off + 8);
    let hf = read_u32_le(buf, off + 12);
    let svcall = read_u32_le(buf, off + 44);
    let pendsv = read_u32_le(buf, off + 56);
    let systick = read_u32_le(buf, off + 60);

    let sp_valid = (0x2000_0400..=0x2002_0000).contains(&sp) && (sp & 0x3) == 0;
    let reset_valid = (min_code..=max_code).contains(&reset) && (reset & 1) == 1;

    VectorTableSummary {
        flash_address: format!("0x{flash_addr:08X}"),
        initial_sp: format!("0x{sp:08X}"),
        reset_handler: format!("0x{reset:08X}"),
        nmi_handler: format!("0x{nmi:08X}"),
        hard_fault_handler: format!("0x{hf:08X}"),
        svcall_handler: format!("0x{svcall:08X}"),
        pendsv_handler: format!("0x{pendsv:08X}"),
        systick_handler: format!("0x{systick:08X}"),
        sp_valid_sram: sp_valid,
        reset_valid_thumb: reset_valid,
    }
}

fn classify_at32f405_periph(addr: u32) -> Option<&'static str> {
    match addr & 0xFFFF_FC00 {
        0x4000_0400 => Some("TMR3 (General Timer)"),
        0x4000_0800 => Some("TMR4 (Matrix / Scan Timer)"),
        0x4000_1000 => Some("TMR6 (Basic Timer)"),
        0x4000_2800 => Some("ERTC (Hardware RTC & Boot Backup Regs)"),
        0x4000_3800 => Some("SPI2 (External NOR Flash / RGB / Wireless)"),
        0x4000_3C00 => Some("SPI3 (128x128 TFT LCD / Peripherals)"),
        0x4000_7000 => Some("PWC (Power Control / Sleep)"),
        0x4001_2000 => Some("ADC1 (Hall-Effect Analog Sensor Readout)"),
        0x4001_3C00 => Some("EXINT (Rotary Encoder & Wake Interrupts)"),
        0x4002_0000 => Some("GPIOA"),
        0x4002_0400 => Some("GPIOB"),
        0x4002_0800 => Some("GPIOC"),
        0x4002_0C00 => Some("GPIOD"),
        0x4002_1400 => Some("GPIOF"),
        0x4002_3000 => Some("CRC (Hardware Integrity Unit)"),
        0x4002_3800 => Some("CRM (216 MHz PLL & Peripheral Clocks)"),
        0x4002_3C00 => Some("FLASH (NVM Controller)"),
        0x4002_6000 => Some("DMA1 (ADC1 Hall-Effect & SPI Channels)"),
        0x4002_6400 => Some("DMA2 (High-Speed Peripheral Transfers)"),
        _ if (addr & 0xFFFC_0000) == 0x4004_0000 => {
            Some("OTGHS (USB 2.0 High-Speed 480 Mbps Internal PHY - 8KHz Polling)")
        }
        _ => None,
    }
}

/// Inspect a full (`0x08000000+`) or app-only (`0x08005000+`) `AT32F405` firmware image.
pub fn inspect_firmware(format: ContainerFormat, fw: &[u8]) -> Result<FirmwareInspectionReport> {
    let has_bootloader = fw.len() > APP_VECTOR_OFFSET + 64
        && &fw[APP_HEADER_OFFSET..APP_HEADER_OFFSET + 8] == b"AT32F405";
    let app_base_off = if has_bootloader { APP_HEADER_OFFSET } else { 0 };
    ensure!(
        fw.len() >= app_base_off + 0x240,
        "Firmware image too small ({} bytes) to contain AT32F405 header + vector table",
        fw.len()
    );

    let magic_slice = &fw[app_base_off..app_base_off + 16];
    let magic_str = String::from_utf8_lossy(magic_slice).to_string();
    let app_magic_valid = magic_slice == APP_MAGIC_TAG;

    let bootloader_vectors = has_bootloader.then(|| {
        parse_vector_table(
            fw,
            0,
            FLASH_BASE,
            FLASH_BASE,
            FLASH_BASE + BOOTLOADER_SIZE as u32,
        )
    });

    let app_vectors = parse_vector_table(
        fw,
        app_base_off + 0x200,
        FLASH_BASE + APP_VECTOR_OFFSET as u32,
        FLASH_BASE + APP_VECTOR_OFFSET as u32,
        FLASH_BASE + 0x0008_0000,
    );

    let crc_full = format!("0x{:08X}", crc32fast::hash(fw));
    let crc_boot =
        has_bootloader.then(|| format!("0x{:08X}", crc32fast::hash(&fw[..BOOTLOADER_SIZE])));
    let app_slice = &fw[app_base_off..];
    let crc_app = format!("0x{:08X}", crc32fast::hash(app_slice));

    // Scan for Bootloader USB VID 0x3151 (`51 31`) and App USB VID 0x3151 (`51 31`)
    let mut boot_vid_pid = None;
    if has_bootloader {
        for i in 0..BOOTLOADER_SIZE.saturating_sub(6) {
            if fw[i] == 0x51 && fw[i + 1] == 0x31 {
                let pid = u16::from_le_bytes([fw[i + 2], fw[i + 3]]);
                boot_vid_pid = Some(format!("0x3151:0x{pid:04X}"));
                break;
            }
        }
    }

    let mut app_vid_pid = None;
    let mut app_bcd = None;
    for i in app_base_off..fw.len().saturating_sub(6) {
        if fw[i] == 0x51 && fw[i + 1] == 0x31 {
            let pid = u16::from_le_bytes([fw[i + 2], fw[i + 3]]);
            let bcd = u16::from_le_bytes([fw[i + 4], fw[i + 5]]);
            app_vid_pid = Some(format!("0x3151:0x{pid:04X}"));
            app_bcd = Some(format!("0x{bcd:04X} (V{bcd:X})"));
            break;
        }
    }

    // Count `dev_id = 3138` (`0x0C42`) references & peripheral pointers in app region
    let mut dev_id_3138_refs = 0usize;
    for i in app_base_off..fw.len().saturating_sub(2) {
        if u16::from_le_bytes([fw[i], fw[i + 1]]) == 3138 {
            dev_id_3138_refs += 1;
        }
    }

    let mut peripherals_detected = BTreeMap::new();
    let mut off = app_base_off + 0x200;
    while off + 4 <= fw.len() {
        let word = read_u32_le(fw, off);
        if let Some(label) = classify_at32f405_periph(word) {
            *peripherals_detected.entry(label.to_string()).or_insert(0) += 1;
        }
        off += 4;
    }

    let app_vectors_valid = app_vectors.sp_valid_sram && app_vectors.reset_valid_thumb;
    let safety = SafetyAudit {
        has_bootloader_region: has_bootloader,
        app_magic_tag: magic_str,
        app_magic_valid,
        app_vectors_valid,
        bootloader_safe_extractable: app_magic_valid && app_vectors_valid,
    };

    Ok(FirmwareInspectionReport {
        source_format: format,
        raw_size_bytes: fw.len(),
        app_partition_bytes: app_slice.len(),
        crc32_full: crc_full,
        crc32_bootloader: crc_boot,
        crc32_app_partition: crc_app,
        bootloader_vectors,
        app_vectors,
        bootloader_usb_vid_pid: boot_vid_pid,
        app_usb_vid_pid: app_vid_pid,
        app_usb_bcd_version: app_bcd,
        dev_id_3138_refs,
        peripherals_detected,
        safety,
    })
}

/// Extract ONLY the safe USB-upgradable application partition (`0x08005000..EOF`),
/// stripping out `0x08000000..0x08004FFF` so the hardware USB IAP bootloader cannot be touched.
pub fn extract_safe_app_partition(fw: &[u8]) -> Result<Vec<u8>> {
    let report = inspect_firmware(ContainerFormat::RawBinary, fw)?;
    ensure!(
        report.safety.bootloader_safe_extractable,
        "Refusing to extract app partition: magic_valid={}, vectors_valid={}",
        report.safety.app_magic_valid,
        report.safety.app_vectors_valid
    );
    if report.safety.has_bootloader_region {
        Ok(fw[APP_HEADER_OFFSET..].to_vec())
    } else {
        Ok(fw.to_vec())
    }
}

/// Safely patch the USB `bcdDevice` version word in the application partition while enforcing
/// byte-for-byte immutability of the `0x08000000..0x08004FFF` bootloader region.
pub fn patch_app_usb_bcd_version(fw: &[u8], new_bcd: u16) -> Result<Vec<u8>> {
    let report = inspect_firmware(ContainerFormat::RawBinary, fw)?;
    ensure!(
        report.safety.bootloader_safe_extractable,
        "Refusing to patch image that fails vector/magic safety audit"
    );

    let app_base_off = if report.safety.has_bootloader_region {
        APP_HEADER_OFFSET
    } else {
        0
    };
    let mut out = fw.to_vec();

    let mut patched = false;
    for i in app_base_off..out.len().saturating_sub(6) {
        // Match `51 31 30 50` (`VID 0x3151`, `PID 0x5030`)
        if out[i] == 0x51 && out[i + 1] == 0x31 && out[i + 2] == 0x30 && out[i + 3] == 0x50 {
            let le = new_bcd.to_le_bytes();
            out[i + 4] = le[0];
            out[i + 5] = le[1];
            patched = true;
            break;
        }
    }
    ensure!(
        patched,
        "Could not locate App USB VID:PID 0x3151:0x5030 in app partition"
    );

    // Hard safety invariant: Bootloader bytes `0..0x5000` MUST be 100% untouched!
    if report.safety.has_bootloader_region {
        assert_eq!(&fw[..BOOTLOADER_SIZE], &out[..BOOTLOADER_SIZE]);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_synthetic_fw() -> Vec<u8> {
        let mut fw = vec![0xFFu8; 0x6000];
        // Bootloader vectors @ 0x0000
        fw[0..4].copy_from_slice(&0x2000_4EB0u32.to_le_bytes());
        fw[4..8].copy_from_slice(&0x0800_02C1u32.to_le_bytes());
        // Bootloader VID:PID @ 0x36ab
        fw[0x36ab..0x36af].copy_from_slice(&[0x51, 0x31, 0x2A, 0x50]);

        // App Header @ 0x5000
        fw[0x5000..0x5010].copy_from_slice(APP_MAGIC_TAG);
        fw[0x5010..0x5200].fill(0);

        // App Vectors @ 0x5200
        fw[0x5200..0x5204].copy_from_slice(&0x2001_8AE0u32.to_le_bytes());
        fw[0x5204..0x5208].copy_from_slice(&0x0800_5501u32.to_le_bytes());

        // App VID:PID + bcdDevice @ 0x5800
        fw[0x5800..0x5806].copy_from_slice(&[0x51, 0x31, 0x30, 0x50, 0x06, 0x05]);
        fw
    }

    #[test]
    fn test_x1_encrypt_decrypt_roundtrip() {
        let raw = make_synthetic_fw();
        let x1 = pack_x1_bytes(&raw, Some(0xA5)).expect("pack x1");
        let unpacked = decrypt_x1_bytes(&x1).expect("decrypt x1");
        assert_eq!(raw, unpacked);
    }

    #[test]
    fn test_inspect_and_safe_patch_preserves_bootloader() {
        let raw = make_synthetic_fw();
        let rep = inspect_firmware(ContainerFormat::RawBinary, &raw).expect("inspect");
        assert!(rep.safety.app_magic_valid);
        assert!(rep.safety.app_vectors_valid);
        assert_eq!(rep.bootloader_usb_vid_pid.as_deref(), Some("0x3151:0x502A"));
        assert_eq!(rep.app_usb_vid_pid.as_deref(), Some("0x3151:0x5030"));

        let patched = patch_app_usb_bcd_version(&raw, 0x0509).expect("patch bcd");
        assert_eq!(&raw[..BOOTLOADER_SIZE], &patched[..BOOTLOADER_SIZE]);
        let rep2 = inspect_firmware(ContainerFormat::RawBinary, &patched).expect("inspect patched");
        assert_eq!(rep2.app_usb_bcd_version.as_deref(), Some("0x0509 (V509)"));
    }
}
