//! Ambilight worker color-smoothing, notification pulse, and Windows helpers.

use std::time::Instant;

use gamakay_protocol::Rgb;

use super::state::AmbilightMode;

/// Apply 3-tap spatial halo smoothing and 1.30x vivid saturation boost in ScreenMirror mode.
pub(super) fn apply_spatial_halo(
    mode: AmbilightMode,
    target_colors: Vec<Rgb>,
) -> Vec<Rgb> {
    if mode != AmbilightMode::ScreenMirror || target_colors.len() < 3 {
        return target_colors;
    }
    let n = target_colors.len();
    (0..n)
        .map(|i| {
            let prev = target_colors[i.saturating_sub(1)];
            let cur = target_colors[i];
            let next = target_colors[(i + 1).min(n - 1)];
            let r_avg = (f32::from(prev.r) * 18.0 + f32::from(cur.r) * 64.0 + f32::from(next.r) * 18.0) / 100.0;
            let g_avg = (f32::from(prev.g) * 18.0 + f32::from(cur.g) * 64.0 + f32::from(next.g) * 18.0) / 100.0;
            let b_avg = (f32::from(prev.b) * 18.0 + f32::from(cur.b) * 64.0 + f32::from(next.b) * 18.0) / 100.0;
            let luma = 0.299 * r_avg + 0.587 * g_avg + 0.114 * b_avg;
            let sat = 1.30_f32;
            Rgb::new(
                (luma + (r_avg - luma) * sat).clamp(0.0, 255.0).round() as u8,
                (luma + (g_avg - luma) * sat).clamp(0.0, 255.0).round() as u8,
                (luma + (b_avg - luma) * sat).clamp(0.0, 255.0).round() as u8,
            )
        })
        .collect()
}

/// Apply asymmetric temporal smoothing (snappy attack on scene cuts, smooth decay on fades).
pub(super) fn apply_temporal_smoothing(
    smoothed_colors: &mut [Rgb],
    spatial_targets: &[Rgb],
    smoothness: u8,
) {
    let base_alpha = (255 - smoothness).max(1) as f32 / 256.0;
    let alpha_up = base_alpha.max(0.38);
    let alpha_down = (base_alpha * 0.65).max(0.08);
    for (cur, target) in smoothed_colors.iter_mut().zip(spatial_targets.iter()) {
        if (i16::from(target.r) - i16::from(cur.r)).abs() <= 1
            && (i16::from(target.g) - i16::from(cur.g)).abs() <= 1
            && (i16::from(target.b) - i16::from(cur.b)).abs() <= 1
        {
            continue;
        }
        let cur_luma = u16::from(cur.r) + u16::from(cur.g) + u16::from(cur.b);
        let tgt_luma = u16::from(target.r) + u16::from(target.g) + u16::from(target.b);
        let alpha = if tgt_luma >= cur_luma { alpha_up } else { alpha_down };
        let r = cur.r as f32 + alpha * (target.r as f32 - cur.r as f32);
        let g = cur.g as f32 + alpha * (target.g as f32 - cur.g as f32);
        let b = cur.b as f32 + alpha * (target.b as f32 - cur.b as f32);
        *cur = Rgb::new(r.round() as u8, g.round() as u8, b.round() as u8);
    }
}

/// Render rainbow wave animation across the LED strip and desk glow buffer.
pub(super) fn render_rainbow(led_count: usize, anim_epoch: Instant) -> (Vec<Rgb>, [Rgb; 16]) {
    let t = anim_epoch.elapsed().as_secs_f32() * 2.5;
    let mut rainbow = vec![Rgb::BLACK; led_count];
    for (i, c) in rainbow.iter_mut().enumerate() {
        let phase = t + (i as f32 * 0.10);
        *c = Rgb::new(
            ((phase.sin() * 0.5 + 0.5) * 255.0) as u8,
            (((phase + 2.09).sin() * 0.5 + 0.5) * 255.0) as u8,
            (((phase + 4.18).sin() * 0.5 + 0.5) * 255.0) as u8,
        );
    }
    let mut glow = [Rgb::BLACK; 16];
    for (col, g_px) in glow.iter_mut().enumerate() {
        let phase = t + (col as f32 * 0.35);
        *g_px = Rgb::new(
            ((phase.sin() * 0.5 + 0.5) * 255.0) as u8,
            (((phase + 2.09).sin() * 0.5 + 0.5) * 255.0) as u8,
            (((phase + 4.18).sin() * 0.5 + 0.5) * 255.0) as u8,
        );
    }
    (rainbow, glow)
}

/// Render audio rhythm reactive palette across the LED strip and desk glow buffer.
pub(super) fn render_audio_rhythm(
    led_count: usize,
    t: f32,
    bands: [f32; 16],
) -> (Vec<Rgb>, [Rgb; 16]) {
    let mut out = vec![Rgb::BLACK; led_count];
    let n = led_count.max(1);
    for (i, c) in out.iter_mut().enumerate() {
        let band = bands[(i * 16) / n];
        let hue = (i as f32 / n as f32) * std::f32::consts::TAU + t * 0.9;
        *c = Rgb::new(
            (((hue.sin() * 0.5 + 0.5) * 255.0) * band) as u8,
            ((((hue + 2.09).sin() * 0.5 + 0.5) * 255.0) * band) as u8,
            ((((hue + 4.18).sin() * 0.5 + 0.5) * 255.0) * band) as u8,
        );
    }
    let mut glow = [Rgb::BLACK; 16];
    for (col, g_px) in glow.iter_mut().enumerate() {
        let band = bands[col];
        let hue = (col as f32 / 16.0) * std::f32::consts::TAU + t * 0.9;
        *g_px = Rgb::new(
            (((hue.sin() * 0.5 + 0.5) * 255.0) * band) as u8,
            ((((hue + 2.09).sin() * 0.5 + 0.5) * 255.0) * band) as u8,
            ((((hue + 4.18).sin() * 0.5 + 0.5) * 255.0) * band) as u8,
        );
    }
    (out, glow)
}

pub(super) fn is_secure_desktop_active() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::System::StationsAndDesktops::{
            CloseDesktop, DESKTOP_ACCESS_FLAGS, GetUserObjectInformationW, OpenInputDesktop,
            UOI_NAME,
        };
        unsafe {
            let Ok(hdesk) = OpenInputDesktop(
                windows::Win32::System::StationsAndDesktops::DESKTOP_CONTROL_FLAGS(0),
                false,
                DESKTOP_ACCESS_FLAGS(0x0001), // DESKTOP_READOBJECTS
            ) else {
                // Access denied to input desktop typically means Winlogon / UAC Secure Desktop is active
                return true;
            };
            let mut buf = [0u16; 64];
            let mut needed = 0u32;
            let ok = GetUserObjectInformationW(
                windows::Win32::Foundation::HANDLE(hdesk.0),
                UOI_NAME,
                Some(buf.as_mut_ptr() as *mut core::ffi::c_void),
                (buf.len() * 2) as u32,
                Some(&mut needed),
            )
            .is_ok();
            let _ = CloseDesktop(hdesk);
            if !ok {
                return false;
            }
            let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let name = String::from_utf16_lossy(&buf[..len]);
            !name.eq_ignore_ascii_case("Default")
        }
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub(super) fn post_process_sampled_leds(
    raw: &[Rgb],
    reverse_order: bool,
    over_brighten: u8,
    luminosity_threshold: u8,
) -> Vec<Rgb> {
    let mut processed = raw.to_vec();
    if luminosity_threshold > 0 || over_brighten > 0 {
        let boost = 100u16 + u16::from(over_brighten.min(100));
        for c in &mut processed {
            if c.r.max(c.g).max(c.b) <= luminosity_threshold {
                *c = Rgb::BLACK;
            } else if over_brighten > 0 {
                c.r = ((u16::from(c.r) * boost) / 100).min(255) as u8;
                c.g = ((u16::from(c.g) * boost) / 100).min(255) as u8;
                c.b = ((u16::from(c.b) * boost) / 100).min(255) as u8;
            }
        }
    }
    if reverse_order {
        processed.reverse();
    }
    processed
}


/// Sync HP Victus / Omen Case RGB with the left edge of the Ambilight strip.
pub(super) fn sync_case_lighting(
    power: bool,
    case_power: bool,
    case_sync: bool,
    left_count: usize,
    smoothed_colors: &[Rgb],
    last_case_rgb: &mut Rgb,
    last_case_update: &mut std::time::Instant,
    state: &std::sync::Arc<std::sync::RwLock<super::state::AmbilightRuntimeState>>,
) {
    use std::time::Duration;
    if power
        && case_power
        && case_sync
        && left_count > 0
        && smoothed_colors.len() >= left_count
    {
        let (sum_r, sum_g, sum_b) = smoothed_colors[..left_count]
            .iter()
            .fold((0u32, 0u32, 0u32), |(r, g, b), c| {
                (r + c.r as u32, g + c.g as u32, b + c.b as u32)
            });
        let n = left_count as u32;
        let left_avg = Rgb::new((sum_r / n) as u8, (sum_g / n) as u8, (sum_b / n) as u8);
        let delta = (left_avg.r as i16 - last_case_rgb.r as i16).abs()
            + (left_avg.g as i16 - last_case_rgb.g as i16).abs()
            + (left_avg.b as i16 - last_case_rgb.b as i16).abs();
        if last_case_update.elapsed() >= Duration::from_millis(1000) && delta >= 20 {
            *last_case_rgb = left_avg;
            *last_case_update = Instant::now();
            if let Ok(mut s) = state.write() {
                s.case_color = left_avg;
            }
            std::thread::spawn(move || {
                crate::windows_pc::set_case_lighting(left_avg.r, left_avg.g, left_avg.b, true);
            });
        }
    } else if (!power || !case_power) && *last_case_rgb != Rgb::BLACK {
        *last_case_rgb = Rgb::BLACK;
        std::thread::spawn(|| {
            crate::windows_pc::set_case_lighting(0, 0, 0, false);
        });
    }
}
