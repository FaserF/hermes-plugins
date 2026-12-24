//! System tray popup menu construction and Win32 window procedure for `omnidesk-tray`.

use std::os::windows::process::CommandExt;
use std::process::Command;

use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, DefWindowProcW, DestroyMenu, GetCursorPos, HWND_BROADCAST,
    MF_CHECKED, MF_POPUP, MF_SEPARATOR, MF_STRING, MF_UNCHECKED, PostQuitMessage, SC_MONITORPOWER,
    SendMessageW, SetForegroundWindow, TPM_BOTTOMALIGN, TPM_LEFTALIGN, TPM_RIGHTBUTTON,
    TrackPopupMenu, WM_COMMAND, WM_LBUTTONDBLCLK, WM_LBUTTONUP, WM_RBUTTONUP, WM_SYSCOMMAND,
    WM_USER,
};
use windows::core::{PCWSTR, w};

use crate::actions::{
    CREATE_NO_WINDOW, is_autostart_enabled, open_studio_url, send_daemon_post, toggle_autostart,
};

pub(crate) const WM_TRAYICON: u32 = WM_USER + 101;

// Menu IDs
const ID_STUDIO: usize = 1001;
const ID_ENGINE_ACCENT: usize = 1002;
const ID_ENGINE_LAMPARRAY: usize = 1003;
const ID_ENGINE_AMBILIGHT: usize = 1004;
const ID_ENGINE_AUDIO: usize = 1005;
const ID_ENGINE_HARDWARE: usize = 1006;

const ID_AMBI_MIRROR: usize = 1010;
const ID_AMBI_MOODLIGHT: usize = 1011;
const ID_AMBI_RAINBOW: usize = 1012;
const ID_AMBI_IDENTIFY: usize = 1013;
const ID_AMBI_POWER: usize = 1014;

const ID_TFT_SYNC_CLOCK: usize = 1020;
const ID_TFT_POWER: usize = 1021;

const ID_PC_LOCK: usize = 1030;
const ID_PC_SLEEP: usize = 1031;
const ID_PC_RESTART: usize = 1032;
const ID_PC_SCREEN_OFF: usize = 1033;

const ID_LIGHT_TOGGLE_ALL: usize = 1050;
const ID_LIGHT_TOGGLE_KEYBOARD: usize = 1051;
const ID_LIGHT_TOGGLE_AMBILIGHT: usize = 1052;
const ID_LIGHT_TOGGLE_CASE: usize = 1053;
const ID_LIGHT_TOGGLE_DESK_GLOW: usize = 1054;

const ID_AUTOSTART: usize = 1040;
const ID_CHECK_UPDATES: usize = 1041;
const ID_EXIT: usize = 1099;

pub(crate) unsafe extern "system" fn window_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    unsafe {
        match msg {
            WM_TRAYICON => {
                let event = lparam.0 as u32;
                if event == WM_RBUTTONUP {
                    let mut pt = POINT::default();
                    let _ = GetCursorPos(&mut pt);
                    let _ = SetForegroundWindow(hwnd);

                    let hmenu = CreatePopupMenu().unwrap();
                    let h_engine = CreatePopupMenu().unwrap();
                    let h_ambi = CreatePopupMenu().unwrap();
                    let h_tft = CreatePopupMenu().unwrap();
                    let h_pc = CreatePopupMenu().unwrap();
                    let h_toggles = CreatePopupMenu().unwrap();

                    // Studio Entry
                    let _ = AppendMenuW(
                        hmenu,
                        MF_STRING,
                        ID_STUDIO,
                        w!("OmniDesk Studio (Live Telemetry)"),
                    );
                    let _ = AppendMenuW(hmenu, MF_SEPARATOR, 0, PCWSTR::null());

                    // Quick Light Controls Submenu
                    let _ = AppendMenuW(
                        h_toggles,
                        MF_STRING,
                        ID_LIGHT_TOGGLE_ALL,
                        w!("Toggle All Lights (Power)"),
                    );
                    let _ = AppendMenuW(h_toggles, MF_SEPARATOR, 0, PCWSTR::null());
                    let _ = AppendMenuW(
                        h_toggles,
                        MF_STRING,
                        ID_LIGHT_TOGGLE_KEYBOARD,
                        w!("Toggle Keyboard RGB"),
                    );
                    let _ = AppendMenuW(
                        h_toggles,
                        MF_STRING,
                        ID_LIGHT_TOGGLE_AMBILIGHT,
                        w!("Toggle Monitor Ambilight"),
                    );
                    let _ = AppendMenuW(
                        h_toggles,
                        MF_STRING,
                        ID_LIGHT_TOGGLE_CASE,
                        w!("Toggle PC Case RGB"),
                    );
                    let _ = AppendMenuW(
                        h_toggles,
                        MF_STRING,
                        ID_LIGHT_TOGGLE_DESK_GLOW,
                        w!("Toggle Hybrid Desk Glow"),
                    );
                    let _ = AppendMenuW(
                        hmenu,
                        MF_POPUP,
                        h_toggles.0 as usize,
                        w!("Quick Light Controls"),
                    );

                    // Lighting Engine Submenu
                    let _ = AppendMenuW(
                        h_engine,
                        MF_STRING,
                        ID_ENGINE_ACCENT,
                        w!("Windows Accent Wave (Opcode 0x0F)"),
                    );
                    let _ = AppendMenuW(
                        h_engine,
                        MF_STRING,
                        ID_ENGINE_LAMPARRAY,
                        w!("Windows 11 Dynamic Lighting"),
                    );
                    let _ = AppendMenuW(
                        h_engine,
                        MF_STRING,
                        ID_ENGINE_AMBILIGHT,
                        w!("Screen Ambilight + Hybrid Desk Glow"),
                    );
                    let _ = AppendMenuW(
                        h_engine,
                        MF_STRING,
                        ID_ENGINE_AUDIO,
                        w!("WASAPI Audio Spectrum Visualizer"),
                    );
                    let _ = AppendMenuW(
                        h_engine,
                        MF_STRING,
                        ID_ENGINE_HARDWARE,
                        w!("Onboard Hardware Effect"),
                    );
                    let _ =
                        AppendMenuW(hmenu, MF_POPUP, h_engine.0 as usize, w!("Lighting Engine"));

                    // Ambilight Submenu
                    let _ = AppendMenuW(
                        h_ambi,
                        MF_STRING,
                        ID_AMBI_MIRROR,
                        w!("Screen Mirroring (DXGI 60 Hz)"),
                    );
                    let _ = AppendMenuW(
                        h_ambi,
                        MF_STRING,
                        ID_AMBI_MOODLIGHT,
                        w!("Warm Moodlight (Candle Glow)"),
                    );
                    let _ = AppendMenuW(
                        h_ambi,
                        MF_STRING,
                        ID_AMBI_RAINBOW,
                        w!("Rainbow Wave Animation"),
                    );
                    let _ = AppendMenuW(
                        h_ambi,
                        MF_STRING,
                        ID_AMBI_IDENTIFY,
                        w!("Identify Strip (Visual Flash)"),
                    );
                    let _ = AppendMenuW(
                        h_ambi,
                        MF_STRING,
                        ID_AMBI_POWER,
                        w!("Toggle Ambilight Power"),
                    );
                    let _ =
                        AppendMenuW(hmenu, MF_POPUP, h_ambi.0 as usize, w!("Monitor Ambilight"));

                    // TFT 128x128 Submenu
                    let _ = AppendMenuW(
                        h_tft,
                        MF_STRING,
                        ID_TFT_SYNC_CLOCK,
                        w!("Sync Clock with Host OS (DD.MM.YY)"),
                    );
                    let _ = AppendMenuW(
                        h_tft,
                        MF_STRING,
                        ID_TFT_POWER,
                        w!("Reset TFT Clock"),
                    );
                    let _ = AppendMenuW(
                        hmenu,
                        MF_POPUP,
                        h_tft.0 as usize,
                        w!("TFT 128\u{00D7}128 LCD"),
                    );

                    // PC Power Submenu
                    let _ = AppendMenuW(h_pc, MF_STRING, ID_PC_LOCK, w!("Lock Workstation"));
                    let _ = AppendMenuW(h_pc, MF_STRING, ID_PC_SLEEP, w!("Sleep"));
                    let _ = AppendMenuW(h_pc, MF_STRING, ID_PC_RESTART, w!("Restart PC"));
                    let _ = AppendMenuW(h_pc, MF_STRING, ID_PC_SCREEN_OFF, w!("Turn Off Displays"));
                    let _ = AppendMenuW(hmenu, MF_POPUP, h_pc.0 as usize, w!("Windows Companion"));

                    let _ = AppendMenuW(hmenu, MF_SEPARATOR, 0, PCWSTR::null());

                    // Autostart Checkbox
                    let autostart_flag = if is_autostart_enabled() {
                        MF_CHECKED
                    } else {
                        MF_UNCHECKED
                    };
                    let _ = AppendMenuW(
                        hmenu,
                        autostart_flag,
                        ID_AUTOSTART,
                        w!("Start with Windows"),
                    );
                    let _ = AppendMenuW(
                        hmenu,
                        MF_STRING,
                        ID_CHECK_UPDATES,
                        w!("Check for Updates... (Channel: Stable)"),
                    );
                    let _ = AppendMenuW(hmenu, MF_SEPARATOR, 0, PCWSTR::null());
                    let _ = AppendMenuW(hmenu, MF_STRING, ID_EXIT, w!("Exit OmniDesk"));

                    let _ = TrackPopupMenu(
                        hmenu,
                        TPM_RIGHTBUTTON | TPM_LEFTALIGN | TPM_BOTTOMALIGN,
                        pt.x,
                        pt.y,
                        Some(0),
                        hwnd,
                        None,
                    );
                    let _ = DestroyMenu(hmenu);
                } else if event == WM_LBUTTONDBLCLK || event == WM_LBUTTONUP {
                    open_studio_url();
                }
                LRESULT(0)
            }
            WM_COMMAND => {
                let cmd_id = wparam.0 & 0xFFFF;
                match cmd_id {
                    ID_STUDIO => open_studio_url(),
                    ID_ENGINE_ACCENT => {
                        send_daemon_post("/api/lighting/mode", r#"{"mode":"win_accent"}"#)
                    }
                    ID_ENGINE_LAMPARRAY => {
                        send_daemon_post("/api/lighting/mode", r#"{"mode":"win11_lamparray"}"#)
                    }
                    ID_ENGINE_AMBILIGHT => {
                        send_daemon_post("/api/lighting/mode", r#"{"mode":"screen_ambilight"}"#)
                    }
                    ID_ENGINE_AUDIO => {
                        send_daemon_post("/api/lighting/mode", r#"{"mode":"audio_rhythm"}"#)
                    }
                    ID_ENGINE_HARDWARE => {
                        send_daemon_post("/api/lighting/mode", r#"{"mode":"hardware"}"#)
                    }
                    ID_AMBI_MIRROR => {
                        send_daemon_post("/api/ambilight/mode", r#"{"mode":"screen_mirror"}"#)
                    }
                    ID_AMBI_MOODLIGHT => {
                        send_daemon_post("/api/ambilight/mode", r#"{"mode":"moodlight"}"#)
                    }
                    ID_AMBI_RAINBOW => {
                        send_daemon_post("/api/ambilight/mode", r#"{"mode":"rainbow"}"#)
                    }
                    ID_AMBI_IDENTIFY => send_daemon_post("/api/ambilight/identify", r#"{}"#),
                    ID_AMBI_POWER => send_daemon_post("/api/ambilight/power", r#"{}"#),
                    ID_TFT_SYNC_CLOCK => send_daemon_post("/api/screen/sync_clock", r#"{}"#),
                    ID_TFT_POWER => send_daemon_post("/api/screen/reset_clock", r#"{}"#),
                    ID_PC_LOCK => {
                        let _ = LockWorkStation();
                    }
                    ID_PC_SLEEP => {
                        let _ = Command::new("rundll32.exe")
                            .args(["powrprof.dll,SetSuspendState", "0,1,0"])
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn();
                    }
                    ID_PC_RESTART => {
                        let _ = Command::new("shutdown")
                            .args(["/r", "/t", "5"])
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn();
                    }
                    ID_PC_SCREEN_OFF => {
                        let _ = SendMessageW(
                            HWND_BROADCAST,
                            WM_SYSCOMMAND,
                            Some(WPARAM(SC_MONITORPOWER as usize)),
                            Some(LPARAM(2)),
                        );
                    }
                    ID_LIGHT_TOGGLE_ALL => send_daemon_post("/api/lighting/toggle_all", r#"{}"#),
                    ID_LIGHT_TOGGLE_KEYBOARD => {
                        send_daemon_post("/api/lighting/mode", r#"{"mode":"toggle"}"#)
                    }
                    ID_LIGHT_TOGGLE_AMBILIGHT => send_daemon_post("/api/ambilight/power", r#"{}"#),
                    ID_LIGHT_TOGGLE_CASE => {
                        send_daemon_post("/api/pc/case_light", r#"{"power":null}"#)
                    }
                    ID_LIGHT_TOGGLE_DESK_GLOW => {
                        send_daemon_post("/api/ambilight/desk_glow", r#"{}"#)
                    }
                    ID_AUTOSTART => {
                        let cur = is_autostart_enabled();
                        toggle_autostart(!cur);
                    }
                    ID_CHECK_UPDATES => {
                        let _ = Command::new("rundll32.exe")
                            .args([
                                "url.dll,FileProtocolHandler",
                                "https://github.com/FaserF/OmniDesk/releases",
                            ])
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn();
                    }
                    ID_EXIT => {
                        PostQuitMessage(0);
                    }
                    _ => {}
                }
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }
}
