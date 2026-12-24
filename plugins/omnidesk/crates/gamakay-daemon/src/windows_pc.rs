//! Windows Host PC Companion & System Telemetry Engine (`DJaeger/homeassistant-windows` level).
//!
//! Provides native Win32 controls for:
//! - Workstation Lock, Sleep, Restart, Shutdown
//! - Monitor power on/off (`SC_MONITORPOWER`)
//! - Media player keystroke injection (Play/Pause, Prev, Next, Volume)
//! - System performance sensors (CPU %, RAM %, Disk Free GB, Active foreground window)
//! - Windows Update status & installation via `Microsoft.Update.Session` COM API

use std::mem::size_of;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Spawn a subprocess without flashing a visible console window on Windows.
fn hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Returns how long the Windows session has had no mouse/keyboard input.
pub fn windows_idle_duration() -> std::time::Duration {
    let mut lii = LASTINPUTINFO {
        cbSize: size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    unsafe {
        if GetLastInputInfo(&mut lii).as_bool() {
            let now_tick32 = (GetTickCount64() & 0xFFFF_FFFF) as u32;
            let elapsed_ms = now_tick32.wrapping_sub(lii.dwTime);
            return std::time::Duration::from_millis(u64::from(elapsed_ms));
        }
    }
    std::time::Duration::ZERO
}

/// Returns `true` when Windows reports active fullscreen/presentation/busy state
/// or active audio playback (e.g. watching a series/movie without moving the mouse).
fn is_media_or_fullscreen_active() -> bool {
    struct MediaCache {
        last_check: Instant,
        last_media_seen: Option<Instant>,
    }
    static CACHE: OnceLock<Mutex<MediaCache>> = OnceLock::new();
    let mutex = CACHE.get_or_init(|| {
        Mutex::new(MediaCache {
            last_check: Instant::now() - Duration::from_secs(10),
            last_media_seen: None,
        })
    });
    let Ok(mut guard) = mutex.lock() else {
        return false;
    };
    if guard.last_check.elapsed() < Duration::from_secs(2) {
        return guard
            .last_media_seen
            .is_some_and(|t| t.elapsed() < Duration::from_secs(20));
    }
    guard.last_check = Instant::now();

    let mut active = false;
    unsafe {
        if let Ok(state) = SHQueryUserNotificationState()
            && (state == QUNS_BUSY
                || state == QUNS_RUNNING_D3D_FULL_SCREEN
                || state == QUNS_PRESENTATION_MODE)
        {
            active = true;
        }
        if !active {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            if let Ok(enumerator) =
                CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
                && let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)
                && let Ok(meter) = device.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None)
                && let Ok(peak) = meter.GetPeakValue()
                && peak > 0.005
            {
                active = true;
            }
        }
    }

    if active {
        guard.last_media_seen = Some(Instant::now());
        true
    } else {
        guard
            .last_media_seen
            .is_some_and(|t| t.elapsed() < Duration::from_secs(20))
    }
}

/// Returns `true` when the user has been idle for at least `idle_off_minutes` (`0` = disabled),
/// unless media playback or fullscreen video/gaming is currently active.
pub fn is_user_idle(idle_off_minutes: u32) -> bool {
    if idle_off_minutes == 0 {
        return false;
    }
    if windows_idle_duration() < Duration::from_secs(u64::from(idle_off_minutes) * 60) {
        return false;
    }
    !is_media_or_fullscreen_active()
}

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tracing::{debug, info};
use windows::Win32::Foundation::{FILETIME, LPARAM, WPARAM};
use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
use windows::Win32::Media::Audio::{IMMDeviceEnumerator, MMDeviceEnumerator, eConsole, eRender};
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx};
use windows::Win32::System::Power::SetSuspendState;
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::System::SystemInformation::{
    GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows::Win32::UI::Shell::{
    QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN, SHQueryUserNotificationState,
};
use windows::Win32::System::Threading::GetSystemTimes;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK,
    VK_MEDIA_STOP, VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_VOLUME_UP, keybd_event,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowTextW, HWND_BROADCAST, SC_MONITORPOWER, SendMessageW,
    WM_SYSCOMMAND,
};
use windows::core::w;

/// Snapshot of host performance telemetry and active window.
#[derive(Debug, Clone, Default)]
pub struct HostMetrics {
    pub cpu_usage_pct: f32,
    pub ram_usage_pct: f32,
    pub ram_total_gb: f32,
    pub ram_free_gb: f32,
    pub disk_free_gb: f32,
    pub disk_total_gb: f32,
    pub active_window: String,
    pub windows_build: String,
    pub gpu_temp_c: Option<f32>,
    pub gpu_power_w: Option<f32>,
    pub gpu_fan_pct: Option<f32>,
    pub gpu_mem_used_mb: Option<f32>,
}

static PREV_IDLE_TIME: AtomicU64 = AtomicU64::new(0);
static PREV_KERNEL_TIME: AtomicU64 = AtomicU64::new(0);
static PREV_USER_TIME: AtomicU64 = AtomicU64::new(0);

fn filetime_to_u64(ft: FILETIME) -> u64 {
    ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
}

/// Sample CPU utilization percentage using Windows kernel system times.
pub fn get_cpu_usage_pct() -> f32 {
    let mut idle = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();

    unsafe {
        if GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).is_err() {
            return 0.0;
        }
    }

    let idle_val = filetime_to_u64(idle);
    let kernel_val = filetime_to_u64(kernel);
    let user_val = filetime_to_u64(user);

    let prev_idle = PREV_IDLE_TIME.swap(idle_val, Ordering::Relaxed);
    let prev_kernel = PREV_KERNEL_TIME.swap(kernel_val, Ordering::Relaxed);
    let prev_user = PREV_USER_TIME.swap(user_val, Ordering::Relaxed);

    if prev_idle == 0 && prev_kernel == 0 && prev_user == 0 {
        return 0.0;
    }

    let diff_idle = idle_val.saturating_sub(prev_idle);
    let diff_kernel = kernel_val.saturating_sub(prev_kernel);
    let diff_user = user_val.saturating_sub(prev_user);

    let total = diff_kernel + diff_user;
    if total == 0 {
        return 0.0;
    }

    let usage = 100.0 * (1.0 - (diff_idle as f32 / total as f32));
    usage.clamp(0.0, 100.0)
}

/// Retrieve host RAM telemetry.
pub fn get_ram_telemetry() -> (f32, f32, f32) {
    let mut mem = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe {
        if GlobalMemoryStatusEx(&mut mem).is_ok() {
            let total_gb = mem.ullTotalPhys as f32 / (1024.0 * 1024.0 * 1024.0);
            let free_gb = mem.ullAvailPhys as f32 / (1024.0 * 1024.0 * 1024.0);
            let pct = mem.dwMemoryLoad as f32;
            (pct, total_gb, free_gb)
        } else {
            (0.0, 16.0, 8.0)
        }
    }
}

/// Retrieve free space on drive C: in GB.
pub fn get_disk_telemetry_c() -> (f32, f32) {
    let mut free_avail = 0u64;
    let mut total_bytes = 0u64;
    let mut total_free = 0u64;

    unsafe {
        if GetDiskFreeSpaceExW(
            w!("C:\\"),
            Some(&mut free_avail),
            Some(&mut total_bytes),
            Some(&mut total_free),
        )
        .is_ok()
        {
            let free_gb = free_avail as f32 / (1024.0 * 1024.0 * 1024.0);
            let total_gb = total_bytes as f32 / (1024.0 * 1024.0 * 1024.0);
            (free_gb, total_gb)
        } else {
            (50.0, 500.0)
        }
    }
}

/// Retrieve the title of the current foreground window.
pub fn get_active_window_title() -> String {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return String::from("Desktop");
        }
        let mut buf = [0u16; 512];
        let len = GetWindowTextW(hwnd, &mut buf);
        if len > 0 {
            String::from_utf16_lossy(&buf[..len as usize])
        } else {
            String::from("Desktop")
        }
    }
}

/// Get current Windows OS build string.
pub fn get_windows_version_string() -> String {
    let output = hidden_command("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "[System.Environment]::OSVersion.Version.ToString() + ' (' + (Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').DisplayVersion + ')'",
        ])
        .output();

    if let Ok(out) = output {
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !s.is_empty() {
            return format!("Windows 11 {s}");
        }
    }
    String::from("Windows 11 26H2 (Build 26300)")
}

/// Query NVIDIA GPU telemetry via `nvidia-smi` (Temp, Power, Fan, VRAM).
pub fn get_nvidia_gpu_telemetry() -> (Option<f32>, Option<f32>, Option<f32>, Option<f32>) {
    let output = hidden_command("nvidia-smi")
        .args([
            "--query-gpu=temperature.gpu,power.draw,fan.speed,memory.used",
            "--format=csv,noheader,nounits",
        ])
        .output();

    if let Ok(out) = output {
        let text = String::from_utf8_lossy(&out.stdout);
        let parts: Vec<&str> = text.trim().split(',').map(|s| s.trim()).collect();
        if parts.len() >= 4 {
            let temp = parts[0].parse::<f32>().ok();
            let power = parts[1].parse::<f32>().ok();
            let fan = parts[2].parse::<f32>().ok();
            let mem = parts[3].parse::<f32>().ok();
            return (temp, power, fan, mem);
        }
    }
    (None, None, None, None)
}

/// Gather full host performance metrics snapshot.
pub fn gather_host_metrics() -> HostMetrics {
    let (ram_pct, ram_total, ram_free) = get_ram_telemetry();
    let (disk_free, disk_total) = get_disk_telemetry_c();
    let (gpu_temp_c, gpu_power_w, gpu_fan_pct, gpu_mem_used_mb) = get_nvidia_gpu_telemetry();

    HostMetrics {
        cpu_usage_pct: (get_cpu_usage_pct() * 10.0).round() / 10.0,
        ram_usage_pct: (ram_pct * 10.0).round() / 10.0,
        ram_total_gb: (ram_total * 10.0).round() / 10.0,
        ram_free_gb: (ram_free * 10.0).round() / 10.0,
        disk_free_gb: (disk_free * 10.0).round() / 10.0,
        disk_total_gb: (disk_total * 10.0).round() / 10.0,
        active_window: get_active_window_title(),
        windows_build: get_windows_version_string(),
        gpu_temp_c,
        gpu_power_w,
        gpu_fan_pct,
        gpu_mem_used_mb,
    }
}

/// Control PC Case RGB Lighting (HP Victus / Omen front panel LED) via HP WMI BIOS interface.
pub fn set_case_lighting(red: u8, green: u8, blue: u8, on: bool) -> bool {
    static WARNED_WMI_ERROR: std::sync::atomic::AtomicBool =
        std::sync::atomic::AtomicBool::new(false);

    let (r, g, b) = if on { (red, green, blue) } else { (0, 0, 0) };
    debug!("Setting HP Victus/Omen Case RGB Lighting: on={on}, RGB=({r}, {g}, {b})");

    let on_byte = if on { 1 } else { 0 };
    let script = format!(
        r#"
        try {{
            $wmi = Get-CimInstance -Namespace root\wmi -ClassName hpqBIntM -ErrorAction Stop
            $inData = New-CimInstance -Namespace root\wmi -ClassName hpqBDataIn -ClientOnly
            $inData.Sign = [byte[]]@(0x53, 0x45, 0x43, 0x55)
            $inData.Command = 0x20008
            $inData.CommandType = 0x03
            $inData.Size = 4
            $inData.hpqBData = [byte[]]@({r}, {g}, {b}, {on_byte})
            $res = Invoke-CimMethod -InputObject $wmi -MethodName hpqBIOSInt4 -Arguments @{{ InData = $inData }} -ErrorAction Stop
            exit 0
        }} catch {{
            [Console]::Error.WriteLine($_.Exception.Message)
            exit 1
        }}
        "#
    );

    match hidden_command("powershell")
        .args(["-NoProfile", "-Command", &script])
        .output()
    {
        Ok(out) if out.status.success() => {
            WARNED_WMI_ERROR.store(false, std::sync::atomic::Ordering::Relaxed);
            true
        }
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            if !WARNED_WMI_ERROR.swap(true, std::sync::atomic::Ordering::Relaxed) {
                tracing::warn!(
                    error = %err,
                    "HP Victus/Omen Case RGB WMI (root\\wmi:hpqBIntM) failed — ensure OmniDeskDaemon runs elevated (Admin / RunLevel Highest)"
                );
            }
            false
        }
        Err(e) => {
            if !WARNED_WMI_ERROR.swap(true, std::sync::atomic::Ordering::Relaxed) {
                tracing::warn!(error = %e, "Failed to invoke PowerShell for HP Case RGB WMI");
            }
            false
        }
    }
}

mod controls;
mod updates;

pub use controls::{
    lock_workstation, media_next_track, media_play_pause, media_prev_track, media_stop,
    media_volume_down, media_volume_mute, media_volume_up, restart_system, set_monitor_power,
    shutdown_system, sleep_system,
};
pub use updates::{
    OmniDeskUpdateStatus, WindowsUpdateItem, WindowsUpdateStatus, check_omnidesk_updates,
    check_windows_updates, detect_primary_mac_address, detect_system_manufacturer,
    detect_system_model, trigger_omnidesk_self_update, trigger_windows_update_install,
};
