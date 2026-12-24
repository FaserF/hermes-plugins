//! `ry-firmware-tools` CLI: Decrypt, repack, inspect, and safely patch RongYuan (`x1`)
//! `AT32F405` firmware images without ever modifying the `0x08000000..0x08004FFF` bootloader.

use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use ry_firmware_tools::{
    decrypt_x1_bytes, extract_safe_app_partition, inspect_firmware, load_any_firmware_bytes,
    pack_x1_bytes, patch_app_usb_bcd_version,
};

#[derive(Parser, Debug)]
#[command(
    name = "ry-firmware-tools",
    version,
    about = "Offline RongYuan x1 firmware container decryptor, AT32F405 vector analyzer & safe patcher"
)]
struct Cli {
    #[command(subcommand)]
    cmd: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Inspect an official `.zip`, obfuscated `resources/x1`, or raw `.bin` AT32F405 firmware image
    Inspect {
        #[arg(short, long)]
        input: PathBuf,
        #[arg(long)]
        json: bool,
    },
    /// Decrypt an official `.zip` or `resources/x1` container into a raw AT32F405 `.bin` image
    DecryptX1 {
        #[arg(short, long)]
        input: PathBuf,
        #[arg(short, long)]
        output: PathBuf,
    },
    /// Pack a raw AT32F405 `.bin` firmware image into a RongYuan `resources/x1` container
    PackX1 {
        #[arg(short, long)]
        input: PathBuf,
        #[arg(short, long)]
        output: PathBuf,
        /// Optional deterministic pad byte (`0..255`) for reproducible builds
        #[arg(long)]
        deterministic_pad: Option<u8>,
    },
    /// Extract ONLY the USB-upgradable `0x08005000+` application partition (strips `0x08000000..0x08004FFF` bootloader)
    ExtractApp {
        #[arg(short, long)]
        input: PathBuf,
        #[arg(short, long)]
        output: PathBuf,
    },
    /// Patch USB `bcdDevice` version inside the `0x08005000+` app partition (bootloader-safe)
    PatchApp {
        #[arg(short, long)]
        input: PathBuf,
        #[arg(short, long)]
        output: PathBuf,
        /// New BCD version in hex (e.g. `0507`) or decimal
        #[arg(long)]
        bcd_hex: String,
    },
}

fn main() -> Result<()> {
    let cli = Cli::parse();

    match cli.cmd {
        Commands::Inspect { input, json } => {
            let bytes =
                fs::read(&input).with_context(|| format!("Failed to read {}", input.display()))?;
            let (fmt, raw) = load_any_firmware_bytes(&bytes)?;
            let report = inspect_firmware(fmt, &raw)?;
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                println!("=== GamaKay TK75 HE V2 / AT32F405 Firmware Inspection ===");
                println!("  Source Format:      {:?}", report.source_format);
                println!(
                    "  Total Raw Size:     {} bytes (0x{:X})",
                    report.raw_size_bytes, report.raw_size_bytes
                );
                println!(
                    "  App Partition Size: {} bytes (0x{:X})",
                    report.app_partition_bytes, report.app_partition_bytes
                );
                println!("  CRC32 (Full):       {}", report.crc32_full);
                if let Some(b_crc) = &report.crc32_bootloader {
                    println!("  CRC32 (Bootloader): {b_crc}");
                }
                println!("  CRC32 (App 0x5000): {}", report.crc32_app_partition);
                println!(
                    "  App Magic Header:   {:?} (valid={})",
                    report.safety.app_magic_tag, report.safety.app_magic_valid
                );
                if let Some(bv) = &report.bootloader_vectors {
                    println!(
                        "  Bootloader Vectors: @ {} | SP={} | Reset={} | USB={}",
                        bv.flash_address,
                        bv.initial_sp,
                        bv.reset_handler,
                        report.bootloader_usb_vid_pid.as_deref().unwrap_or("n/a")
                    );
                }
                println!(
                    "  App Vectors:        @ {} | SP={} | Reset={} (valid={})",
                    report.app_vectors.flash_address,
                    report.app_vectors.initial_sp,
                    report.app_vectors.reset_handler,
                    report.safety.app_vectors_valid
                );
                println!(
                    "  App USB Identity:   {} | bcdDevice={} | dev_id=3138 refs={}",
                    report.app_usb_vid_pid.as_deref().unwrap_or("n/a"),
                    report.app_usb_bcd_version.as_deref().unwrap_or("n/a"),
                    report.dev_id_3138_refs
                );
                println!("  AT32F405 Peripherals Referenced:");
                for (periph, cnt) in &report.peripherals_detected {
                    println!("    - {periph}: {cnt} refs");
                }
                println!(
                    "  Safety Verdict:     {}",
                    if report.safety.bootloader_safe_extractable {
                        "PASS (Bootloader boundary intact; 0x08005000+ app partition verified)"
                    } else {
                        "FAIL (Do NOT flash)"
                    }
                );
            }
        }

        Commands::DecryptX1 { input, output } => {
            let bytes =
                fs::read(&input).with_context(|| format!("Failed to read {}", input.display()))?;
            let (_, raw) = if bytes.starts_with(b"PK\x03\x04") {
                load_any_firmware_bytes(&bytes)?
            } else {
                (
                    ry_firmware_tools::ContainerFormat::RongYuanX1,
                    decrypt_x1_bytes(&bytes)?,
                )
            };
            let report = inspect_firmware(ry_firmware_tools::ContainerFormat::RawBinary, &raw)?;
            fs::write(&output, &raw)
                .with_context(|| format!("Failed to write {}", output.display()))?;
            println!(
                "Decrypted {} bytes -> {} (Magic={:?}, App Reset={}, CRC32={})",
                raw.len(),
                output.display(),
                report.safety.app_magic_tag,
                report.app_vectors.reset_handler,
                report.crc32_full
            );
        }

        Commands::PackX1 {
            input,
            output,
            deterministic_pad,
        } => {
            let raw =
                fs::read(&input).with_context(|| format!("Failed to read {}", input.display()))?;
            let report = inspect_firmware(ry_firmware_tools::ContainerFormat::RawBinary, &raw)?;
            anyhow::ensure!(
                report.safety.bootloader_safe_extractable,
                "Refusing to pack image failing AT32F405 safety check"
            );
            let packed = pack_x1_bytes(&raw, deterministic_pad)?;
            fs::write(&output, &packed)
                .with_context(|| format!("Failed to write {}", output.display()))?;
            println!(
                "Packed {} raw bytes -> {} x1 bytes at {}",
                raw.len(),
                packed.len(),
                output.display()
            );
        }

        Commands::ExtractApp { input, output } => {
            let bytes = fs::read(&input)?;
            let (_, raw) = load_any_firmware_bytes(&bytes)?;
            let app_only = extract_safe_app_partition(&raw)?;
            fs::write(&output, &app_only)?;
            println!(
                "Extracted bootloader-safe application partition ({} bytes @ 0x08005000+) -> {}",
                app_only.len(),
                output.display()
            );
        }

        Commands::PatchApp {
            input,
            output,
            bcd_hex,
        } => {
            let clean = bcd_hex
                .trim()
                .trim_start_matches("0x")
                .trim_start_matches("0X");
            let bcd = u16::from_str_radix(clean, 16)
                .context("Invalid --bcd-hex value (expected hex like `0507`)")?;
            let bytes = fs::read(&input)?;
            let (_, raw) = load_any_firmware_bytes(&bytes)?;
            let patched = patch_app_usb_bcd_version(&raw, bcd)?;
            fs::write(&output, &patched)?;
            println!(
                "Patched App USB bcdDevice to 0x{bcd:04X} (Bootloader 0x08000000..0x08004FFF verified untouched) -> {}",
                output.display()
            );
        }
    }

    Ok(())
}
