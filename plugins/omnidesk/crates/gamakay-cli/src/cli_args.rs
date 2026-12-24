//! CLI argument definitions for `gamakay-cli`.

use std::path::PathBuf;

use clap::{Parser, Subcommand};

#[derive(Debug, Parser)]
#[command(
    name = "gamakay-cli",
    version,
    about = "Open-source configurator, diagnostics & RGB/TFT tool for GamaKay, Akko 5075 & CM Storm Rapid-i keyboards"
)]
pub(crate) struct Cli {
    /// Emit machine-readable JSON output where supported.
    #[arg(long, global = true)]
    pub(crate) json: bool,

    /// Target specific keyboard by model/VID/PID substring (e.g. `tk75`, `akko`, `5030`, `4011`, `rapid`).
    #[arg(long, global = true)]
    pub(crate) device: Option<String>,

    #[command(subcommand)]
    pub(crate) command: Commands,
}

#[derive(Debug, Subcommand)]
pub(crate) enum Commands {
    /// List all connected OmniDesk keyboards and HID vendor interfaces (100% read-only).
    Devices,

    /// Read full hardware identity, firmware versions, battery, profile, polling & LED state (100% read-only).
    Info,

    /// Read or configure main per-key hardware RGB lighting (`Opcode 0x87 / 0x07`).
    Rgb {
        /// Effect name (e.g. `always_on`, `wave`, `breath`, `ripple`, `screen_color`, `off`). Omit to read current.
        #[arg(long)]
        effect: Option<String>,
        /// Hex color (`#RRGGBB`), default `#00B4FF`.
        #[arg(long, default_value = "#00B4FF")]
        color: String,
        /// Brightness step `0..=4`.
        #[arg(long, default_value_t = 4)]
        brightness: u8,
        /// Speed step `0..=4`.
        #[arg(long, default_value_t = 2)]
        speed: u8,
        /// Enable multicolor rainbow dazzle.
        #[arg(long)]
        dazzle: bool,
        /// Confirm writing LED setting to keyboard EEPROM.
        #[arg(long)]
        confirm_write: bool,
    },

    /// Read or configure side lightbar RGB (`Opcode 0x88 / 0x08`).
    SideRgb {
        #[arg(long)]
        effect: Option<String>,
        #[arg(long, default_value = "#00B4FF")]
        color: String,
        #[arg(long, default_value_t = 4)]
        brightness: u8,
        #[arg(long, default_value_t = 2)]
        speed: u8,
        #[arg(long)]
        dazzle: bool,
        #[arg(long)]
        confirm_write: bool,
    },

    /// Stream a smooth 60 FPS physical-coordinate rainbow wave into MCU SRAM (`Opcode 0x0F`, zero Flash wear).
    StreamTest {
        /// Duration in seconds.
        #[arg(long, default_value_t = 4)]
        seconds: u64,
        /// Also switch `0x07` mode to `ScreenColor (21)` before streaming and restore afterward (writes mode byte).
        #[arg(long)]
        switch_mode: bool,
    },

    /// Read or switch active onboard profile (`1..=4`).
    Profile {
        /// Target profile `1..=4` (omit to read active profile).
        number: Option<u8>,
        #[arg(long)]
        confirm_write: bool,
    },

    /// Read or change USB / 2.4 GHz polling rate (`125, 250, 500, 1000, 2000, 4000, 8000` Hz).
    Polling {
        hz: Option<u16>,
        #[arg(long)]
        confirm_write: bool,
    },

    /// Read Hall-Effect analog settings (Actuation, Rapid Trigger, Deadzones, Mode) for all or one key.
    HeInfo {
        /// Optional key filter (e.g. `KeyW`, `W`, `Space`, `Escape`).
        #[arg(long)]
        key: Option<String>,
    },

    /// Configure Hall-Effect Actuation / Rapid Trigger on a key (`Opcode 0x65`).
    HeSet {
        /// Key ID or label (e.g. `KeyW`, `A`, `Space`).
        #[arg(long)]
        key: String,
        /// Actuation point in mm (`0.1 .. 3.3`).
        #[arg(long, default_value_t = 1.2)]
        actuation_mm: f32,
        /// Release point in mm (`0.1 .. 3.3`).
        #[arg(long, default_value_t = 1.0)]
        release_mm: f32,
        /// Enable Rapid Trigger (`RT`).
        #[arg(long)]
        rt: bool,
        /// Rapid Trigger press sensitivity in mm (`0.005 .. 2.5`).
        #[arg(long, default_value_t = 0.05)]
        rt_press_mm: f32,
        /// Rapid Trigger release sensitivity in mm (`0.005 .. 2.5`).
        #[arg(long, default_value_t = 0.05)]
        rt_lift_mm: f32,
        #[arg(long)]
        confirm_write: bool,
    },

    /// Configure a Snap-Tap (`SOCD`) opposed key pair (e.g. `--key-a KeyA --key-b KeyD`).
    SnapTap {
        #[arg(long, default_value = "KeyA")]
        key_a: String,
        #[arg(long, default_value = "KeyD")]
        key_b: String,
        #[arg(long)]
        rt: bool,
        #[arg(long)]
        confirm_write: bool,
    },

    /// Live Hall-Effect key travel monitor (`subcmd 254`, read-only polling).
    LiveTravel {
        /// Poll duration in seconds.
        #[arg(long, default_value_t = 5)]
        seconds: u64,
    },

    /// Read and display the 82-key ISO-DE + Rotary Knob keymap for a profile (`0x8A`, read-only).
    KeymapDump {
        /// Profile number `1..=4`.
        #[arg(long, default_value_t = 1)]
        profile: u8,
        /// Dump Fn layer instead of base layer (`0x90`).
        #[arg(long)]
        fn_layer: bool,
    },

    /// Bind a Home Assistant `KC_HA_01..32` Smart-Home trigger to a key or Fn-layer slot.
    BindHaKey {
        #[arg(long)]
        key: String,
        /// Smart-Home action ID `1..=32`.
        #[arg(long)]
        action_id: u8,
        /// Bind on the Fn layer (`0x10`) instead of base layer (`0x0A`).
        #[arg(long)]
        fn_layer: bool,
        #[arg(long, default_value_t = 1)]
        profile: u8,
        #[arg(long)]
        confirm_write: bool,
    },

    /// Sync current host clock to the keyboard's 128×128 TFT RTC (`Opcode 0x28`, RAM-only).
    ScreenClock {
        #[arg(long)]
        year: Option<u16>,
        #[arg(long)]
        month: Option<u8>,
        #[arg(long)]
        day: Option<u8>,
        #[arg(long)]
        hour: Option<u8>,
        #[arg(long)]
        minute: Option<u8>,
        #[arg(long)]
        second: Option<u8>,
    },

    /// Push CPU/Temp/RAM/Disk telemetry to the 128×128 TFT screen (`Opcode 0x22`, RAM-only).
    ScreenSysinfo {
        #[arg(long, default_value_t = 18)]
        cpu_pct: u8,
        #[arg(long, default_value_t = 48)]
        cpu_temp_c: u8,
        #[arg(long, default_value_t = 8)]
        mem_used_gb: u16,
        #[arg(long, default_value_t = 16)]
        mem_total_gb: u16,
        #[arg(long, default_value_t = 420)]
        disk_free_gb: u16,
        #[arg(long, default_value_t = 1000)]
        disk_total_gb: u16,
    },

    /// Render a 128×128 Home Assistant / notification card to PNG preview and/or TFT SPI Flash (`0x25`).
    ScreenCard {
        #[arg(long, default_value = "HOME ASSISTANT")]
        title: String,
        #[arg(long, default_value = "21.5 C")]
        value: String,
        #[arg(long, default_value = "Living Room")]
        subtitle: String,
        #[arg(long, default_value = "homeassistant.local")]
        footer: String,
        #[arg(long, default_value = "#00BEFF")]
        accent: String,
        /// Save rendered 128×128 PNG preview locally without touching keyboard Flash.
        #[arg(long)]
        preview_png: Option<PathBuf>,
        /// Optional TFT SPI Flash image slot `0..=4` to upload to (requires `--confirm-flash-write`).
        #[arg(long)]
        upload_slot: Option<u8>,
        #[arg(long)]
        confirm_flash_write: bool,
    },

    /// Professional Windows installer for OmniDesk background service & tray companion.
    Install {
        /// Run silently without confirmation or prompts.
        #[arg(short, long)]
        silent: bool,
        /// Installation target directory (default: `%ProgramFiles%\OmniDesk` or `%LocalAppData%\Programs\OmniDesk`).
        #[arg(long)]
        dir: Option<PathBuf>,
        /// Path to custom `omnidesk.toml` configuration to deploy.
        #[arg(long)]
        config: Option<PathBuf>,
    },

    /// Clean uninstallation of OmniDesk service and autostart tasks.
    Uninstall {
        /// Run silently without confirmation.
        #[arg(short, long)]
        silent: bool,
        /// Remove all user configuration and logs as well.
        #[arg(long)]
        purge: bool,
    },

    /// Check for and apply OmniDesk software updates from GitHub.
    Update {
        /// Release channel: stable, beta, dev (default: beta).
        #[arg(long, default_value = "beta")]
        channel: String,
        /// Only check for updates without downloading or installing.
        #[arg(long)]
        check: bool,
        /// Run silently without prompting.
        #[arg(short, long)]
        silent: bool,
    },
}
