#![windows_subsystem = "windows"]

//! `gamakay-daemon` — Windows 11 Dynamic Lighting (`LampArray`), Ambilight/Audio RGB Engine,
//! and Home Assistant MQTT / REST / WebSocket Bridge for GamaKay TK75 HE V2 (ISO-DE).

pub mod ambilight;
pub mod ble_probe;
pub mod config;
pub mod homeassistant;
pub mod lighting_bridge;
pub mod logitech;
pub mod windows_pc;

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use anyhow::Result;
use clap::{Parser, Subcommand};
use tokio::sync::{broadcast, mpsc};
use tracing::info;
use windows::Win32::System::Threading::{
    BELOW_NORMAL_PRIORITY_CLASS, GetCurrentProcess, SetPriorityClass,
};

use crate::config::{DaemonConfig, LightingOwnerMode};
use crate::homeassistant::{ApiContext, build_http_router, spawn_mqtt_bridge};
use crate::lighting_bridge::{
    SharedLightingState, spawn_lamp_array_pipe_server, spawn_peripheral_discovery_worker,
    spawn_usb_hardware_worker,
};

#[derive(Debug, Parser)]
#[command(
    name = "gamakay-daemon",
    version,
    about = "Background service for Windows 11 Dynamic Lighting (LampArray), Ambilight/Audio RGB, and Home Assistant integration"
)]
struct Cli {
    /// Optional path to `daemon.toml`.
    #[arg(long, global = true)]
    config: Option<PathBuf>,

    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Run the real-time lighting bridge, Named Pipe server, REST/WS API, and MQTT Auto-Discovery daemon.
    Run {
        /// Override initial lighting mode (`win11_lamparray`, `win_accent`, `screen_ambilight`, `audio_rhythm`, `hardware`).
        #[arg(long)]
        mode: Option<String>,
        /// Enable MQTT bridge and connect to the given Home Assistant DNS host (e.g. `homeassistant.local`).
        #[arg(long)]
        mqtt_host: Option<String>,
    },

    /// Enumerate paired Bluetooth LE (`PAN1080`) GamaKay devices and inspect their GATT services.
    ProbeBle,

    /// Print a documented default `daemon.toml` configuration to stdout.
    PrintDefaultConfig,
}

#[tokio::main]
async fn main() -> Result<()> {
    // Resource preservation rule: run background daemon at BelowNormal priority on Gaming PC
    unsafe {
        let _ = SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS);
    }

    // Single-instance enforcement: prevent duplicate daemon processes fighting over COM3 / USB HID
    let _single_instance_guard = unsafe {
        use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
        use windows::Win32::System::Threading::CreateMutexW;
        use windows::core::w;
        let handle = CreateMutexW(None, true, w!("Global\\OmniDeskDaemonSingleInstance"));
        if GetLastError() == ERROR_ALREADY_EXISTS {
            eprintln!("Another instance of omnidesk-daemon is already running; exiting cleanly.");
            return Ok(());
        }
        handle.ok()
    };

    let log_dir = if let Ok(pd) = std::env::var("ProgramData") {
        PathBuf::from(pd).join("OmniDesk").join("logs")
    } else if let Ok(la) = std::env::var("LOCALAPPDATA") {
        PathBuf::from(la).join("OmniDesk").join("logs")
    } else {
        PathBuf::from("logs")
    };
    let _ = std::fs::create_dir_all(&log_dir);
    let log_file_path = log_dir.join("omnidesk-daemon.log");

    // Bounded log rotation: if log file > 10 MB, rotate to omnidesk-daemon.log.1
    if let Ok(meta) = std::fs::metadata(&log_file_path)
        && meta.len() > 10 * 1024 * 1024
    {
        let old_log = log_dir.join("omnidesk-daemon.log.1");
        let _ = std::fs::remove_file(&old_log);
        let _ = std::fs::rename(&log_file_path, &old_log);
    }

    if let Ok(file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_file_path)
    {
        tracing_subscriber::fmt()
            .with_env_filter(
                tracing_subscriber::EnvFilter::try_from_default_env()
                    .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
            )
            .with_writer(file)
            .with_ansi(false)
            .init();
    } else {
        tracing_subscriber::fmt()
            .with_env_filter(
                tracing_subscriber::EnvFilter::try_from_default_env()
                    .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
            )
            .init();
    }

    let cli = Cli::parse();
    let mut cfg = DaemonConfig::load_or_default(cli.config.as_deref())?;

    match cli.command.unwrap_or(Commands::Run {
        mode: None,
        mqtt_host: None,
    }) {
        Commands::PrintDefaultConfig => {
            println!("{}", cfg.to_pretty_toml()?);
        }

        Commands::ProbeBle => {
            let devices = ble_probe::probe_paired_gamakay_ble()?;
            println!("{}", serde_json::to_string_pretty(&devices)?);
        }

        Commands::Run { mode, mqtt_host } => {
            if let Some(m) = mode
                && let Some(parsed) = LightingOwnerMode::from_name(&m)
            {
                cfg.lighting_mode = parsed;
            }
            if let Some(host) = mqtt_host {
                cfg.mqtt.enabled = true;
                cfg.mqtt.host = host;
            }

            let state = Arc::new(RwLock::new(SharedLightingState::new(&cfg)));
            let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
            let (event_tx, _) = broadcast::channel(128);

            let ambilight_state = Arc::new(RwLock::new(ambilight::AmbilightRuntimeState::new(
                cfg.ambilight.led_count,
                cfg.ambilight.gamma,
                cfg.ambilight.smoothness,
            )));

            // 1. Ambilight Serial Worker & Screen Sampler (WS2812B over USB Serial)
            ambilight::spawn_ambilight_worker(
                cfg.ambilight.clone(),
                cfg.idle_off_minutes,
                Arc::clone(&ambilight_state),
                Arc::clone(&state),
            );

            // 2. Named Pipe Server for UMDF2 Virtual LampArray Driver
            spawn_lamp_array_pipe_server(cfg.lamp_array_pipe.clone(), Arc::clone(&state));

            // 3. 60 Hz USB HID RAM RGB Compositor & Hardware Worker (with Hybrid Desk Glow)
            spawn_usb_hardware_worker(
                cfg.clone(),
                Arc::clone(&state),
                Arc::clone(&ambilight_state),
                cmd_rx,
                event_tx.clone(),
            );

            // 3b. Multi-Keyboard Discovery Worker (TK75 HE V2, Akko 5075, CM Storm Rapid-i)
            spawn_peripheral_discovery_worker(Arc::clone(&state));

            let via_device_pc = if cfg.windows_pc.enabled && cfg.windows_pc.link_peripherals {
                Some(cfg.windows_pc.device_id.clone())
            } else {
                None
            };
            let pc_config_url = cfg
                .mqtt
                .configuration_url
                .clone()
                .unwrap_or_else(|| format!("http://{}/api/status", cfg.http_bind));

            let cfg_path = cli.config.clone();
            let shared_cfg = Arc::new(RwLock::new(cfg.clone()));
            let logitech_ctrl: logitech::SharedLogitechController =
                Arc::new(tokio::sync::RwLock::new(None));

            let api_ctx = ApiContext {
                state: Arc::clone(&state),
                cmd_tx,
                event_tx,
                api_token: cfg.api_token.clone(),
                ambilight_state: Arc::clone(&ambilight_state),
                cfg: Arc::clone(&shared_cfg),
                config_path: cfg_path,
                logitech: Arc::clone(&logitech_ctrl),
            };

            // 4. Home Assistant MQTT Auto-Discovery Bridge (Keyboard + Mouse + Ambilight + PC)
            spawn_mqtt_bridge(cfg.mqtt.clone(), api_ctx.clone());

            // 4b. Background 30s Live TFT Card Updater
            homeassistant::spawn_live_tft_worker(api_ctx.clone());

            // 5. Logitech Mouse Native HID++ Integration
            logitech::spawn_logitech_worker(
                cfg.mqtt.clone(),
                via_device_pc,
                Some(pc_config_url),
                logitech_ctrl,
            );

            // 6. Local HTTP REST + WebSocket API (`127.0.0.1:17890`)
            let app = build_http_router(api_ctx);
            let listener = tokio::net::TcpListener::bind(&cfg.http_bind).await?;
            info!(
                http_bind = %cfg.http_bind,
                initial_mode = %cfg.lighting_mode.as_str(),
                ambilight_port = %cfg.ambilight.serial_port,
                "omnidesk-daemon is running (Ctrl+C to stop)"
            );
            axum::serve(listener, app).await?;
        }
    }

    Ok(())
}
