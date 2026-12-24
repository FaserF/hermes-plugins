//! Daemon IPC, launcher, and Windows autostart helpers for `omnidesk-tray`.

use std::os::windows::process::CommandExt;
use std::process::Command;

pub(crate) const CREATE_NO_WINDOW: u32 = 0x08000000;

pub(crate) fn send_daemon_post(endpoint: &str, body_json: &str) {
    let ep = endpoint.to_string();
    let body = body_json.to_string();
    std::thread::spawn(move || {
        use std::io::{Read, Write};
        use std::net::{SocketAddr, TcpStream};
        use std::time::Duration;
        let addr: SocketAddr = ([127, 0, 0, 1], 17890).into();
        if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_secs(2)) {
            let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let req = format!(
                "POST {ep} HTTP/1.1\r\nHost: 127.0.0.1:17890\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            if stream.write_all(req.as_bytes()).is_ok() {
                let _ = stream.flush();
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
            }
        }
    });
}

pub(crate) fn open_studio_url() {
    let _ = Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", "http://127.0.0.1:17890/"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

/// Ensure `omnidesk-daemon.exe` is running silently in the background (no CMD window, no scripts).
pub(crate) fn ensure_daemon_running() {
    let addr: std::net::SocketAddr = "127.0.0.1:17890".parse().expect("valid addr");
    if std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(500)).is_ok() {
        return;
    }
    // Check if the single-instance mutex already exists before spawning duplicate
    unsafe {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{OpenMutexW, SYNCHRONIZATION_ACCESS_RIGHTS};
        use windows::core::w;
        if let Ok(h) = OpenMutexW(SYNCHRONIZATION_ACCESS_RIGHTS(0x00100000), false, w!("Global\\OmniDeskDaemonSingleInstance")) {
            let _ = CloseHandle(h);
            return;
        }
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(dir) = exe.parent() else {
        return;
    };
    let daemon_exe = ["omnidesk-daemon.exe", "gamakay-daemon.exe"]
        .into_iter()
        .map(|name| dir.join(name))
        .find(|p| p.is_file());
    let Some(daemon_path) = daemon_exe else {
        return;
    };
    let cfg_path = dir.join("omnidesk.toml");
    let mut cmd = Command::new(&daemon_path);
    cmd.current_dir(dir).creation_flags(CREATE_NO_WINDOW);
    if cfg_path.is_file() {
        cmd.args(["run", "--config"]).arg(&cfg_path);
    } else {
        cmd.arg("run");
    }
    let _ = cmd.spawn();
}

pub(crate) fn is_autostart_enabled() -> bool {
    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "((Get-ItemProperty 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'OmniDesk' -ErrorAction SilentlyContinue) -ne $null) -or ((Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'OmniDesk' -ErrorAction SilentlyContinue) -ne $null)",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    if let Ok(out) = output {
        String::from_utf8_lossy(&out.stdout).trim() == "True"
    } else {
        false
    }
}

pub(crate) fn toggle_autostart(enable: bool) {
    let exe = std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    let script = if enable {
        format!(
            "Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'OmniDeskDaemon','GamaKayOpenSoftDaemon' -ErrorAction SilentlyContinue; if ((Get-ItemProperty 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'OmniDesk' -ErrorAction SilentlyContinue) -eq $null) {{ Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'OmniDesk' -Value '\"{}\" --background' -Force }}",
            exe.replace('\'', "''")
        )
    } else {
        "Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'OmniDesk','OmniDeskDaemon','GamaKayOpenSoftDaemon' -ErrorAction SilentlyContinue; Remove-ItemProperty -Path 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'OmniDesk','OmniDeskDaemon','GamaKayOpenSoftDaemon' -ErrorAction SilentlyContinue".to_string()
    };
    let _ = Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}
