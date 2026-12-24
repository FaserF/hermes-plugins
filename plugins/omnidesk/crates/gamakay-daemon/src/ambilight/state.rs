//! Ambilight mode enums, runtime state, hex color conversion, and solar scheduling.

use std::time::Instant;

use gamakay_protocol::Rgb;

/// Ambilight operating modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum AmbilightMode {
    /// Screen mirroring via GPU DXGI Desktop Duplication.
    #[default]
    ScreenMirror,
    /// Solid moodlight or custom static color / palette.
    Moodlight,
    /// Animated rainbow wave across the strip.
    Rainbow,
    /// Windows 11 Dynamic Lighting (HID LampArray Named Pipe) mirrored to Ambilight.
    Win11LampArray,
    /// Windows 11 System Accent Color mirrored to Ambilight.
    WinAccent,
    /// WASAPI System Audio Loopback Reactive Spectrum Ambilight.
    AudioRhythm,
    /// Native Arduino FastLED Fire2012 effect (0% PC CPU).
    HwFire,
    /// Native Arduino FastLED Ocean/Pacifica wave (0% PC CPU).
    HwOcean,
    /// Native Arduino FastLED Confetti sparkles (0% PC CPU).
    HwConfetti,
}

impl AmbilightMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ScreenMirror => "screen_ambilight",
            Self::Moodlight => "moodlight",
            Self::Rainbow => "rainbow",
            Self::Win11LampArray => "win11_lamparray",
            Self::WinAccent => "win_accent",
            Self::AudioRhythm => "audio_rhythm",
            Self::HwFire => "hw_fire",
            Self::HwOcean => "hw_ocean",
            Self::HwConfetti => "hw_confetti",
        }
    }

    pub fn hw_fx_id(self) -> Option<u8> {
        match self {
            Self::HwFire => Some(1),
            Self::HwOcean => Some(2),
            Self::HwConfetti => Some(3),
            _ => None,
        }
    }

    #[allow(clippy::should_implement_trait)]
    pub fn from_str(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "moodlight" | "mood" | "solid" | "static" => Self::Moodlight,
            "rainbow" | "rainbow_wave" => Self::Rainbow,
            "win11_lamparray" | "win11_dynamic_lighting" | "lamparray" | "dynamic_lighting" => {
                Self::Win11LampArray
            }
            "win_accent" | "accent" => Self::WinAccent,
            "audio_rhythm" | "audio" | "music" => Self::AudioRhythm,
            "hw_fire" | "fire" | "fire2012" => Self::HwFire,
            "hw_ocean" | "ocean" | "pacifica" => Self::HwOcean,
            "hw_confetti" | "confetti" => Self::HwConfetti,
            "screen_mirror" | "screen_ambilight" | "ambilight" => Self::ScreenMirror,
            _ => Self::ScreenMirror,
        }
    }
}

/// Shared runtime state for Ambilight.
pub struct AmbilightRuntimeState {
    pub power: bool,
    pub mode: AmbilightMode,
    pub brightness: u8,
    pub gamma: f32,
    pub smoothness: u8,
    pub desk_glow: bool,
    pub case_sync: bool,
    pub case_power: bool,
    pub case_color: Rgb,
    pub moodlight_color: Rgb,
    pub led_colors: Vec<Rgb>,
    pub desk_glow_colors: [Rgb; 16],
    pub identify_until: Option<Instant>,
    pub standby_mode: String,
    pub standby_color: Rgb,
    pub standby_brightness: u8,
    pub standby_timeout_sec: u8,
    pub standby_time_adaptive: bool,
    pub daylight_auto_schedule: bool,
    pub boot_mode: String,
    pub pending_standby_sync: bool,
    pub notify_overlay: Option<(Rgb, Instant, bool)>,
    pub black_bar_removal: bool,
    pub reverse_order: bool,
    pub over_brighten: u8,
    pub luminosity_threshold: u8,
}

impl AmbilightRuntimeState {
    pub fn new(led_count: usize, gamma: f32, smoothness: u8) -> Self {
        Self {
            power: true,
            mode: AmbilightMode::ScreenMirror,
            brightness: 100,
            gamma,
            smoothness,
            desk_glow: true,
            case_sync: true,
            case_power: true,
            case_color: Rgb::new(0, 180, 255),
            moodlight_color: Rgb::new(255, 147, 41), // warm candlelight default
            led_colors: vec![Rgb::BLACK; led_count],
            desk_glow_colors: [Rgb::BLACK; 16],
            identify_until: None,
            standby_mode: String::from("static_color"),
            standby_color: Rgb::new(255, 255, 255),
            standby_brightness: 200,
            standby_timeout_sec: 10,
            standby_time_adaptive: true,
            daylight_auto_schedule: true,
            boot_mode: String::from("off"),
            pending_standby_sync: true,
            notify_overlay: None,
            black_bar_removal: false,
            reverse_order: false,
            over_brighten: 17,
            luminosity_threshold: 2,
        }
    }

    pub fn trigger_identify(&mut self, duration: Duration) {
        self.identify_until = Some(Instant::now() + duration);
    }

    pub fn trigger_notify(&mut self, color: Rgb, duration: Duration, top_only: bool) {
        self.notify_overlay = Some((color, Instant::now() + duration, top_only));
    }
}

#[derive(Debug, Clone, Copy, serde::Serialize)]
pub struct SolarScheduleStatus {
    pub is_daylight: bool,
    pub sunrise_hour: f32,
    pub sunset_hour: f32,
    pub current_hour: f32,
    pub adaptive_standby_brightness: u8,
}

pub fn parse_hex_rgb(hex: &str) -> Option<Rgb> {
    let h = hex.trim().trim_start_matches('#');
    if h.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&h[0..2], 16).ok()?;
    let g = u8::from_str_radix(&h[2..4], 16).ok()?;
    let b = u8::from_str_radix(&h[4..6], 16).ok()?;
    Some(Rgb::new(r, g, b))
}

pub fn format_hex_rgb(c: Rgb) -> String {
    format!("#{:02X}{:02X}{:02X}", c.r, c.g, c.b)
}

fn day_of_year(year: u16, month: u16, day: u16) -> u16 {
    let is_leap = (year.is_multiple_of(4) && !year.is_multiple_of(100)) || year.is_multiple_of(400);
    let mdays = [
        31u16,
        if is_leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let m_idx = (month.clamp(1, 12) - 1) as usize;
    let sum: u16 = mdays[..m_idx].iter().sum();
    sum + day.clamp(1, 31)
}

fn local_date_time() -> (u16, u16, u16, u16, u16) {
    #[cfg(windows)]
    {
        use windows::Win32::System::SystemInformation::GetLocalTime;
        let st = unsafe { GetLocalTime() };
        (st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute)
    }
    #[cfg(not(windows))]
    {
        (2026, 11, 16, 21, 0)
    }
}

/// Approximate Central European (~50°N) sunrise/sunset and time-of-day standby brightness.
pub fn current_solar_schedule(base_standby_bri: u8) -> SolarScheduleStatus {
    let (year, month, day, hour, minute) = local_date_time();
    let doy = day_of_year(year, month, day);
    let angle = 2.0 * std::f32::consts::PI * ((doy as f32) - 172.0) / 365.25;
    let season = angle.cos(); // +1 at summer solstice, -1 at winter solstice

    let sunrise_hour = 6.79 - 1.54 * season;
    let sunset_hour = 18.96 + 2.54 * season;
    let current_hour = hour as f32 + (minute as f32 / 60.0);
    let is_daylight = current_hour >= sunrise_hour && current_hour < sunset_hour;

    // Smooth time-of-day brightness multiplier for disconnect white:
    // 08:00..20:00 -> 100%, 20:00..23:30 -> 100% -> 38%, 23:30..06:00 -> 35%, 06:00..08:00 -> 35% -> 100%
    let mult = if (8.0..20.0).contains(&current_hour) {
        1.0
    } else if (20.0..23.5).contains(&current_hour) {
        let t = (current_hour - 20.0) / 3.5;
        1.0 - 0.62 * t
    } else if !(6.0..23.5).contains(&current_hour) {
        0.35
    } else {
        let t = (current_hour - 6.0) / 2.0;
        0.35 + 0.65 * t
    };

    let adaptive = ((f32::from(base_standby_bri) * mult).round() as i32).clamp(24, 255) as u8;
    SolarScheduleStatus {
        is_daylight,
        sunrise_hour,
        sunset_hour,
        current_hour,
        adaptive_standby_brightness: adaptive,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
