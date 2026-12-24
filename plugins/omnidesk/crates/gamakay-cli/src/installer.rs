//! Professional Windows installer and uninstaller for OmniDesk background service & tray companion.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use anyhow::{Context, Result, bail};

#[cfg(windows)]
pub(crate) const CREATE_NO_WINDOW: u32 = 0x08000000;

fn check_is_elevated() -> bool {
    let mut cmd = Command::new("net");
    cmd.arg("session");
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output();
    matches!(out, Ok(o) if o.status.success())
}

fn default_user_dir() -> Result<PathBuf> {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        Ok(PathBuf::from(local_app_data)
            .join("Programs")
            .join("OmniDesk"))
    } else {
        bail!("Could not resolve %LOCALAPPDATA% directory");
    }
}

fn find_first_existing(candidates: &[PathBuf]) -> Option<PathBuf> {
    for p in candidates {
        if p.exists() {
            return Some(p.clone());
        }
    }
    None
}

fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dst.join(entry.file_name()))?;
        } else {
            std::fs::copy(entry.path(), dst.join(entry.file_name()))?;
        }
    }
    Ok(())
}

fn stop_omnidesk_processes() {
    let procs = [
        "gamakay-daemon.exe",
        "omnidesk-daemon.exe",
        "omnidesk-tray.exe",
    ];
    for p in &procs {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/IM", p, "/T"]);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.output();
    }
    let mut cmd = Command::new("schtasks");
    cmd.args(["/End", "/TN", "OmniDeskDaemon"]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.output();
}

fn register_autostart(
    daemon_path: &Path,
    tray_path: &Path,
    config_path: &Path,
    silent: bool,
) -> Result<()> {
    let is_elevated = check_is_elevated();
    let runlevel_param = if is_elevated { "-RunLevel Highest" } else { "" };
    let daemon_str = daemon_path.to_string_lossy().replace('\'', "''");
    let config_str = config_path.to_string_lossy().replace('\'', "''");

    let script = format!(
        r#"
        $ErrorActionPreference = 'Stop'
        Unregister-ScheduledTask -TaskName 'GamaKayOpenSoftDaemon' -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
        Unregister-ScheduledTask -TaskName 'OmniDeskDaemon' -Confirm:$false -ErrorAction SilentlyContinue | Out-Null

        if ({is_elevated_str}) {{
            try {{
                # Run at user logon in Session 1 with Highest (Admin) privileges so BOTH HP WMI BIOS and DXGI Screen Ambilight work
                $action = New-ScheduledTaskAction -Execute '{daemon_str}' -Argument 'run --config "{config_str}"'
                $trigger = New-ScheduledTaskTrigger -AtLogOn
                $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest
                $settings = New-ScheduledTaskSettingsSet -Priority 7 -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0 -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
                Register-ScheduledTask -TaskName 'OmniDeskDaemon' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'OmniDesk Universal Desktop, Peripherals & Ambient Intelligence Suite' -Force | Out-Null
            }} catch {{
                $action = New-ScheduledTaskAction -Execute '{daemon_str}' -Argument 'run --config "{config_str}"'
                $trigger = New-ScheduledTaskTrigger -AtLogOn
                $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive {runlevel_param}
                $settings = New-ScheduledTaskSettingsSet -Priority 7 -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0 -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
                Register-ScheduledTask -TaskName 'OmniDeskDaemon' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'OmniDesk Universal Desktop, Peripherals & Ambient Intelligence Suite' -Force | Out-Null
            }}
        }} else {{
            try {{
                $action = New-ScheduledTaskAction -Execute '{daemon_str}' -Argument 'run --config "{config_str}"'
                $trigger = New-ScheduledTaskTrigger -AtLogOn
                $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
                $settings = New-ScheduledTaskSettingsSet -Priority 7 -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0 -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
                Register-ScheduledTask -TaskName 'OmniDeskDaemon' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'OmniDesk Universal Desktop, Peripherals & Ambient Intelligence Suite' -Force | Out-Null
            }} catch {{}}
        }}

        # Always remove any legacy or accidental OmniDeskDaemon from Run keys to prevent console popups
        Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'OmniDeskDaemon' -ErrorAction SilentlyContinue
        Remove-ItemProperty -Path 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'OmniDeskDaemon' -ErrorAction SilentlyContinue
        "#,
        is_elevated_str = if is_elevated { "$true" } else { "$false" },
    );

    let mut ps = Command::new("powershell");
    ps.args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script]);
    #[cfg(windows)]
    ps.creation_flags(CREATE_NO_WINDOW);
    let _ = ps.output();

    if tray_path.exists() {
        let tray_str = format!("\"{}\"", tray_path.display());
        let target_reg_key = if is_elevated {
            "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"
        } else {
            "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"
        };
        let mut reg = Command::new("reg");
        reg.args([
            "add",
            target_reg_key,
            "/v",
            "OmniDesk",
            "/t",
            "REG_SZ",
            "/d",
            &tray_str,
            "/f",
        ]);
        #[cfg(windows)]
        reg.creation_flags(CREATE_NO_WINDOW);
        let _ = reg.output();

        // If elevated, clean up user-level HKCU entry so there's no duplicate tray launch
        if is_elevated {
            let mut reg_del = Command::new("reg");
            reg_del.args([
                "delete",
                "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
                "/v",
                "OmniDesk",
                "/f",
            ]);
            #[cfg(windows)]
            reg_del.creation_flags(CREATE_NO_WINDOW);
            let _ = reg_del.output();
        }
    }

    if !silent {
        println!("Registered OmniDesk autostart (BelowNormal priority, elevated={is_elevated}).");
    }

    Ok(())
}

fn start_services(daemon_path: &Path, tray_path: &Path, config_path: &Path) {
    let mut cmd = Command::new("schtasks");
    cmd.args(["/Run", "/TN", "OmniDeskDaemon"]);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let res = cmd.output();

    let started_via_task = matches!(res, Ok(o) if o.status.success());
    if !started_via_task && daemon_path.exists() {
        let mut d_cmd = Command::new(daemon_path);
        d_cmd.args(["run", "--config", &config_path.to_string_lossy()]);
        if let Some(parent) = daemon_path.parent() {
            d_cmd.current_dir(parent);
        }
        d_cmd
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        d_cmd.creation_flags(0x08000200); // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
        let _ = d_cmd.spawn();
    }

    if tray_path.exists() {
        let mut t_cmd = Command::new(tray_path);
        if let Some(parent) = tray_path.parent() {
            t_cmd.current_dir(parent);
        }
        t_cmd
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        t_cmd.creation_flags(0x08000200); // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
        let _ = t_cmd.spawn();
    }
}

pub(crate) fn handle_install(
    silent: bool,
    dir: Option<PathBuf>,
    config: Option<PathBuf>,
) -> Result<()> {
    if !silent {
        println!("========================================================");
        println!(" OmniDesk Professional Windows Service & Tray Installer ");
        println!("========================================================");
    }

    let is_elevated = check_is_elevated();
    let target_dir = if let Some(d) = dir {
        d
    } else if is_elevated {
        if let Ok(pf) = std::env::var("ProgramFiles") {
            PathBuf::from(pf).join("OmniDesk")
        } else {
            default_user_dir()?
        }
    } else {
        default_user_dir()?
    };

    if !silent {
        println!("Target directory: {}", target_dir.display());
    }
    std::fs::create_dir_all(&target_dir)
        .with_context(|| format!("Failed to create target directory {}", target_dir.display()))?;

    let current_exe = std::env::current_exe().context("Failed to determine current exe path")?;
    let current_dir = current_exe
        .parent()
        .context("Failed to find current exe directory")?;

    let daemon_src = find_first_existing(&[
        current_dir.join("gamakay-daemon.exe"),
        current_dir.join("omnidesk-daemon.exe"),
        PathBuf::from("target/release/gamakay-daemon.exe"),
        PathBuf::from("target/release/omnidesk-daemon.exe"),
    ]);

    let tray_src = find_first_existing(&[
        current_dir.join("omnidesk-tray.exe"),
        PathBuf::from("target/release/omnidesk-tray.exe"),
    ]);

    let cli_src = find_first_existing(&[
        current_dir.join("gamakay-cli.exe"),
        current_dir.join("omnidesk-cli.exe"),
        PathBuf::from("target/release/gamakay-cli.exe"),
        PathBuf::from("target/release/omnidesk-cli.exe"),
    ]);

    stop_omnidesk_processes();

    let target_daemon = target_dir.join("omnidesk-daemon.exe");
    let target_daemon_legacy = target_dir.join("gamakay-daemon.exe");
    let target_tray = target_dir.join("omnidesk-tray.exe");
    let target_cli = target_dir.join("omnidesk-cli.exe");
    let target_cli_legacy = target_dir.join("gamakay-cli.exe");

    if let Some(src) = daemon_src
        && src != target_daemon
    {
        let _ = std::fs::copy(&src, &target_daemon);
        let _ = std::fs::copy(&src, &target_daemon_legacy);
    }
    if let Some(src) = tray_src
        && src != target_tray
    {
        let _ = std::fs::copy(&src, &target_tray);
    }
    if let Some(src) = cli_src
        && src != target_cli
    {
        let _ = std::fs::copy(&src, &target_cli);
        let _ = std::fs::copy(&src, &target_cli_legacy);
    }

    let target_config = target_dir.join("omnidesk.toml");
    if let Some(cfg) = config {
        std::fs::copy(&cfg, &target_config)
            .with_context(|| format!("Failed to copy specified config from {}", cfg.display()))?;
        if !silent {
            println!("Deployed configuration from {}", cfg.display());
        }
    } else if !target_config.exists()
        && let Some(src_cfg) = find_first_existing(&[
            current_dir.join("omnidesk.toml"),
            current_dir.join("omnidesk.example.toml"),
            PathBuf::from("omnidesk.toml"),
            PathBuf::from("omnidesk.example.toml"),
        ])
    {
        let _ = std::fs::copy(&src_cfg, &target_config);
        if !silent {
            println!(
                "Deployed default config template to {}",
                target_config.display()
            );
        }
    }

    let target_web = target_dir.join("web-studio");
    if let Some(src_web) = find_first_existing(&[
        current_dir.join("web-studio"),
        current_dir.join("dist"),
        PathBuf::from("apps/gamakay-ui/dist"),
    ]) {
        let _ = copy_dir_all(&src_web, &target_web);
    }

    register_autostart(&target_daemon, &target_tray, &target_config, silent)?;
    start_services(&target_daemon, &target_tray, &target_config);

    if !silent {
        println!("--------------------------------------------------------");
        println!(" OmniDesk successfully installed and running!           ");
        println!("   Daemon:  {}", target_daemon.display());
        println!("   Tray:    {}", target_tray.display());
        println!("   Config:  {}", target_config.display());
        println!("========================================================");
    }

    Ok(())
}

pub(crate) fn handle_uninstall(silent: bool, purge: bool) -> Result<()> {
    if !silent {
        println!("========================================================");
        println!(" OmniDesk Uninstaller                                   ");
        println!("========================================================");
    }

    stop_omnidesk_processes();

    let mut cmd1 = Command::new("schtasks");
    cmd1.args(["/Delete", "/TN", "OmniDeskDaemon", "/F"]);
    #[cfg(windows)]
    cmd1.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd1.output();

    let mut cmd2 = Command::new("schtasks");
    cmd2.args(["/Delete", "/TN", "GamaKayOpenSoftDaemon", "/F"]);
    #[cfg(windows)]
    cmd2.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd2.output();

    let mut reg1 = Command::new("reg");
    reg1.args([
        "delete",
        "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
        "/v",
        "OmniDeskDaemon",
        "/f",
    ]);
    #[cfg(windows)]
    reg1.creation_flags(CREATE_NO_WINDOW);
    let _ = reg1.output();

    let mut reg2 = Command::new("reg");
    reg2.args([
        "delete",
        "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
        "/v",
        "OmniDesk",
        "/f",
    ]);
    #[cfg(windows)]
    reg2.creation_flags(CREATE_NO_WINDOW);
    let _ = reg2.output();

    let mut reg3 = Command::new("reg");
    reg3.args([
        "delete",
        "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
        "/v",
        "OmniDeskDaemon",
        "/f",
    ]);
    #[cfg(windows)]
    reg3.creation_flags(CREATE_NO_WINDOW);
    let _ = reg3.output();

    let mut reg4 = Command::new("reg");
    reg4.args([
        "delete",
        "HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
        "/v",
        "OmniDesk",
        "/f",
    ]);
    #[cfg(windows)]
    reg4.creation_flags(CREATE_NO_WINDOW);
    let _ = reg4.output();

    if purge {
        if let Ok(user_dir) = default_user_dir()
            && user_dir.exists()
        {
            let _ = std::fs::remove_dir_all(&user_dir);
        }
        if let Ok(pf) = std::env::var("ProgramFiles") {
            let pf_dir = PathBuf::from(pf).join("OmniDesk");
            if pf_dir.exists() {
                let _ = std::fs::remove_dir_all(&pf_dir);
            }
        }
        if let Ok(pd) = std::env::var("ProgramData") {
            let pd_dir = PathBuf::from(pd).join("OmniDesk");
            if pd_dir.exists() {
                let _ = std::fs::remove_dir_all(&pd_dir);
            }
        }
    }

    if !silent {
        println!("OmniDesk was successfully uninstalled.");
        if purge {
            println!("All configuration files and program data were purged.");
        }
    }

    Ok(())
}
