//! Win32 host power controls and multimedia key injection.

use super::*;

// ---------------------------------------------------------------------------
// Win32 Host Control Actions
// ---------------------------------------------------------------------------

/// Lock the Windows workstation immediately.
pub fn lock_workstation() -> bool {
    info!("Locking workstation via Win32 LockWorkStation()");
    unsafe { LockWorkStation().is_ok() }
}

/// Put system to sleep (S3 suspend state).
pub fn sleep_system() -> bool {
    info!("Putting system to sleep via Win32 SetSuspendState(0, 0, 0)");
    unsafe { SetSuspendState(0, 0, 0) != 0 }
}

/// Trigger graceful restart with 5 second countdown.
pub fn restart_system() -> bool {
    info!("Triggering system restart via shutdown /r /t 5");
    hidden_command("shutdown")
        .args([
            "/r",
            "/t",
            "5",
            "/c",
            "Restart initiated from Home Assistant",
        ])
        .spawn()
        .is_ok()
}

/// Trigger graceful shutdown with 10 second countdown.
pub fn shutdown_system() -> bool {
    info!("Triggering system shutdown via shutdown /s /t 10");
    hidden_command("shutdown")
        .args([
            "/s",
            "/t",
            "10",
            "/c",
            "Shutdown initiated from Home Assistant",
        ])
        .spawn()
        .is_ok()
}

/// Toggle monitor power: `true` = wake/on (`-1`), `false` = sleep/off (`2`).
pub fn set_monitor_power(power_on: bool) {
    let lparam_val = if power_on { -1 } else { 2 };
    info!("Setting monitor power state: power_on={power_on} (lparam={lparam_val})");
    unsafe {
        let _ = SendMessageW(
            HWND_BROADCAST,
            WM_SYSCOMMAND,
            Some(WPARAM(SC_MONITORPOWER as usize)),
            Some(LPARAM(lparam_val)),
        );
    }
}

// ---------------------------------------------------------------------------
// Multimedia Key Control
// ---------------------------------------------------------------------------

fn send_vk_key(vk: VIRTUAL_KEY) {
    unsafe {
        keybd_event(vk.0 as u8, 0, Default::default(), 0);
        keybd_event(vk.0 as u8, 0, KEYEVENTF_KEYUP, 0);
    }
}

pub fn media_play_pause() {
    debug!("Sending VK_MEDIA_PLAY_PAUSE");
    send_vk_key(VK_MEDIA_PLAY_PAUSE);
}

pub fn media_next_track() {
    debug!("Sending VK_MEDIA_NEXT_TRACK");
    send_vk_key(VK_MEDIA_NEXT_TRACK);
}

pub fn media_prev_track() {
    debug!("Sending VK_MEDIA_PREV_TRACK");
    send_vk_key(VK_MEDIA_PREV_TRACK);
}

pub fn media_stop() {
    debug!("Sending VK_MEDIA_STOP");
    send_vk_key(VK_MEDIA_STOP);
}

pub fn media_volume_up() {
    debug!("Sending VK_VOLUME_UP");
    send_vk_key(VK_VOLUME_UP);
}

pub fn media_volume_down() {
    debug!("Sending VK_VOLUME_DOWN");
    send_vk_key(VK_VOLUME_DOWN);
}

pub fn media_volume_mute() {
    debug!("Sending VK_VOLUME_MUTE");
    send_vk_key(VK_VOLUME_MUTE);
}
