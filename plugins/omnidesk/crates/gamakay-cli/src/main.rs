//! `gamakay-cli` — Full-featured open-source CLI for the GamaKay TK75 HE V2 (ISO-DE).

mod cli_args;
mod commands;
mod devices_cmd;
mod installer;
mod updater;

use anyhow::Result;
use clap::Parser;
use gamakay_protocol::{Rgb, ScreenCard};

use crate::cli_args::{Cli, Commands};
use crate::commands::dispatch_device_command;
use crate::devices_cmd::{handle_devices, handle_rapid_info, open_target_device};
use crate::installer::{handle_install, handle_uninstall};
use crate::updater::handle_update;

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("warn")),
        )
        .init();

    let cli = Cli::parse();

    // Allow offline PNG card preview without requiring hardware connection
    if let Commands::ScreenCard {
        ref title,
        ref value,
        ref subtitle,
        ref footer,
        ref accent,
        ref preview_png,
        upload_slot: None,
        ..
    } = cli.command
    {
        let card = ScreenCard {
            title: title.clone(),
            value: value.clone(),
            subtitle: subtitle.clone(),
            footer: footer.clone(),
            accent_color: Rgb::from_hex(accent)?,
            ..ScreenCard::default()
        };
        let frame = card.render_rgb565();
        if let Some(path) = preview_png {
            card.save_png_preview(path)?;
            println!(
                "Saved 128x128 RGB565 preview ({} bytes) to {}",
                frame.len(),
                path.display()
            );
        } else {
            println!(
                "Rendered 128x128 RGB565 frame ({} bytes). Pass --preview-png <file> or --upload-slot <0..4> --confirm-flash-write.",
                frame.len()
            );
        }
        return Ok(());
    }

    if let Commands::Install {
        silent,
        dir,
        config,
    } = cli.command
    {
        return handle_install(silent, dir, config);
    }

    if let Commands::Uninstall { silent, purge } = cli.command {
        return handle_uninstall(silent, purge);
    }

    if let Commands::Update {
        channel,
        check,
        silent,
    } = cli.command
    {
        return handle_update(&channel, check, silent);
    }

    if matches!(cli.command, Commands::Devices) {
        return handle_devices(cli.json);
    }

    if let Some(ref filter) = cli.device
        && filter.to_ascii_lowercase().contains("rapid")
        && matches!(cli.command, Commands::Info)
    {
        return handle_rapid_info(cli.json);
    }

    let mut dev = open_target_device(cli.device.as_deref())?;
    dispatch_device_command(&mut dev, cli.command, cli.json)
}
