#![windows_subsystem = "windows"]

//! `omnidesk-tray` — Native Windows System Tray Companion.
//!
//! Provides a background system tray icon with quick menus for:
//! - OmniDesk Studio launcher
//! - Lighting Engine switching (Win Accent, LampArray, Ambilight, Audio, Hardware)
//! - Ambilight controls (Screen Mirror, Moodlight, Rainbow, Identify)
//! - 128×128 TFT LCD Clock Sync & Screen Power
//! - Windows Host Controls (Sleep, Lock, Restart, Screen Off)
//! - Autostart with Windows toggle

mod actions;
mod menu;

use std::mem::zeroed;
use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;

use anyhow::Result;
use tracing::info;
use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::CreateMutexW;
use windows::Win32::UI::Shell::{
    NIF_ICON, NIF_MESSAGE, NIF_TIP, NIM_ADD, NIM_DELETE, NOTIFYICONDATAW, Shell_NotifyIconW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DispatchMessageW, GetMessageW, HICON, IDI_APPLICATION, IMAGE_ICON,
    LR_LOADFROMFILE, LoadIconW, LoadImageW, MSG, RegisterClassExW, WNDCLASSEXW,
    WS_OVERLAPPEDWINDOW,
};
use windows::core::{PCWSTR, w};

use crate::actions::{ensure_daemon_running, open_studio_url};
use crate::menu::{WM_TRAYICON, window_proc};

const EMBEDDED_ICON_BYTES: &[u8] = include_bytes!("../../../assets/branding/icon.ico");

fn main() -> Result<()> {
    let background_only = std::env::args().any(|a| a == "--background" || a == "--minimized");

    // True single-instance check for the tray app itself (not the background daemon port 17890!)
    let _tray_mutex = unsafe {
        let h = CreateMutexW(None, true, w!("Local\\OmniDeskTraySingleInstance"))?;
        if GetLastError() == ERROR_ALREADY_EXISTS {
            if !background_only {
                open_studio_url();
            }
            return Ok(());
        }
        h
    };

    tracing_subscriber::fmt::init();
    info!("Starting OmniDesk System Tray Companion");

    unsafe {
        let hinstance = GetModuleHandleW(None)?;
        let class_name = w!("OmniDeskTrayClass");

        let wc = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(window_proc),
            hInstance: hinstance.into(),
            lpszClassName: class_name,
            ..zeroed()
        };
        let _ = RegisterClassExW(&wc);

        let hwnd = CreateWindowExW(
            Default::default(),
            class_name,
            w!("OmniDesk Tray Window"),
            WS_OVERLAPPEDWINDOW,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(hinstance.into()),
            None,
        )?;

        // Load Icon from installed directory, workspace branding, or embedded fallback
        let mut icon_candidates: Vec<PathBuf> = Vec::new();
        if let Ok(exe) = std::env::current_exe()
            && let Some(dir) = exe.parent()
        {
            icon_candidates.push(dir.join("icon.ico"));
            icon_candidates.push(dir.join("assets").join("branding").join("icon.ico"));
        }
        icon_candidates.push(PathBuf::from(r"assets\branding\icon.ico"));

        let resolved_icon = icon_candidates
            .into_iter()
            .find(|p| p.is_file())
            .or_else(|| {
                let tmp = std::env::temp_dir().join("omnidesk-tray-icon.ico");
                if std::fs::write(&tmp, EMBEDDED_ICON_BYTES).is_ok() {
                    Some(tmp)
                } else {
                    None
                }
            });

        let hicon = resolved_icon.and_then(|p| {
            let wide: Vec<u16> = p
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            LoadImageW(
                None,
                PCWSTR(wide.as_ptr()),
                IMAGE_ICON,
                32,
                32,
                LR_LOADFROMFILE,
            )
            .ok()
        });

        let mut nid = NOTIFYICONDATAW {
            cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: hwnd,
            uID: 1,
            uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP,
            uCallbackMessage: WM_TRAYICON,
            ..zeroed()
        };

        if let Some(h) = hicon {
            nid.hIcon = HICON(h.0);
        } else if let Ok(default_icon) = LoadIconW(None, IDI_APPLICATION) {
            nid.hIcon = default_icon;
        }

        let tip = "OmniDesk — Universal Desktop & Ambient Intelligence\0";
        for (i, c) in tip.encode_utf16().take(127).enumerate() {
            nid.szTip[i] = c;
        }

        let _ = Shell_NotifyIconW(NIM_ADD, &nid);
        ensure_daemon_running();

        info!("OmniDesk System Tray Icon active in taskbar notification area");

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = DispatchMessageW(&msg);
        }

        let _ = Shell_NotifyIconW(NIM_DELETE, &nid);
    }

    Ok(())
}
