//! Native Ambilight (Adalight / WS2812B over USB Serial) & Hybrid Desk Glow Engine.
//!
//! Features:
//! - Direct high-speed serial streaming (Adalight protocol, configurable baud and serial COM port, 8N1).
//! - WS2812B color ordering (configurable `GRB`, `RGB`, `BRG`, etc.).
//! - Fully configurable hardware geometry (custom LED counts for Left, Top, Right, Bottom).
//! - GPU DXGI Desktop Duplication border screen sampling.
//! - Hybrid Desk Glow: extracts bottom screen slice (16 zones) and streams into keyboard key matrix and side lightbars.
//! - Non-blocking, instant-response runtime state (no legacy locks or busy states).
//! - Native Home Assistant MQTT Auto-Discovery entities.


mod dxgi;
mod gdi;
mod state;
mod streamer;
mod viewport;
mod worker;
mod worker_effects;

pub use state::{
    format_hex_rgb, parse_hex_rgb, current_solar_schedule, AmbilightMode,
    AmbilightRuntimeState, SolarScheduleStatus,
};
pub use streamer::AdalightStreamer;
pub use viewport::ActiveViewport;
pub use worker::spawn_ambilight_worker;

#[cfg(test)]
mod tests {
    use super::*;
    use super::worker_effects::post_process_sampled_leds;

    #[test]
    fn test_prismatik_black_bar_removal_and_color_accuracy() {
        let w = 160usize;
        let h = 100usize;
        let pitch = w * 4;
        let mut buf = vec![0u8; h * pitch];

        // Fill active 21:9 center region (y = 20..80, x = 15..145) with pure bright Red (B=0, G=0, R=240)
        // Leave top/bottom letterbox (0..20, 80..100) and left/right pillarbox (0..15, 145..160) black
        for y in 20..80 {
            for x in 15..145 {
                let off = y * pitch + x * 4;
                buf[off] = 0; // B
                buf[off + 1] = 0; // G
                buf[off + 2] = 240; // R
                buf[off + 3] = 255; // A
            }
        }
        // Put a single stray white pixel inside the top black bar (must be ignored by >=2 probe filter)
        let stray = 4 * pitch + (w / 2) * 4;
        buf[stray] = 255;
        buf[stray + 1] = 255;
        buf[stray + 2] = 255;

        let vp = unsafe { detect_active_viewport(buf.as_ptr(), pitch, w, h) };
        assert!((18..=22).contains(&vp.top), "unexpected top={}", vp.top);
        assert!(
            (78..=82).contains(&vp.bottom),
            "unexpected bottom={}",
            vp.bottom
        );
        assert!((13..=17).contains(&vp.left), "unexpected left={}", vp.left);
        assert!(
            (143..=147).contains(&vp.right),
            "unexpected right={}",
            vp.right
        );

        let mut leds = vec![Rgb::BLACK; 76];
        let mut desk = [Rgb::BLACK; 16];
        unsafe {
            sample_display_edges_and_desk_glow(
                buf.as_ptr(),
                pitch,
                w,
                h,
                20,
                36,
                20,
                &mut leds,
                &mut desk,
            );
        }

        // Top center LED and desk glow must see pure Red (240, 0, 0), NOT black bar or swapped green!
        assert_eq!(leds[38], Rgb::new(240, 0, 0));
        assert_eq!(desk[8], Rgb::new(240, 0, 0));
    }

    #[test]
    fn test_black_screen_with_center_spinner_stays_black() {
        let w = 160usize;
        let h = 100usize;
        let pitch = w * 4;
        let mut buf = vec![0u8; h * pitch];

        // Simulate Windows Restart / Boot screen: 98% pure black with a bright white
        // loading spinner + text in the center (x = 64..96, y = 38..62).
        for y in 38..62 {
            for x in 64..96 {
                let off = y * pitch + x * 4;
                buf[off] = 255;
                buf[off + 1] = 255;
                buf[off + 2] = 255;
                buf[off + 3] = 255;
            }
        }

        let vp = unsafe { detect_active_viewport(buf.as_ptr(), pitch, w, h) };
        assert_eq!(vp.left, 0);
        assert_eq!(vp.top, 0);
        assert_eq!(vp.right, w);
        assert_eq!(vp.bottom, h);

        let mut leds = vec![Rgb::BLACK; 76];
        let mut desk = [Rgb::BLACK; 16];
        unsafe {
            sample_display_edges_and_desk_glow(
                buf.as_ptr(),
                pitch,
                w,
                h,
                20,
                36,
                20,
                &mut leds,
                &mut desk,
            );
        }
        assert!(leds.iter().all(|&c| c == Rgb::BLACK));
        assert!(desk.iter().all(|&c| c == Rgb::BLACK));
    }

    #[test]
    fn test_idle_timeout_never_compounds_over_brighten_or_flips() {
        let raw = vec![
            Rgb::new(100, 40, 10),
            Rgb::new(1, 1, 1),
            Rgb::new(10, 80, 120),
        ];
        let expected_first = post_process_sampled_leds(&raw, true, 17, 2);
        // Must be reversed: index 0 becomes last element boosted by 1.17x, index 1 becomes BLACK
        assert_eq!(expected_first[0], Rgb::new(11, 93, 140));
        assert_eq!(expected_first[1], Rgb::BLACK);
        assert_eq!(expected_first[2], Rgb::new(117, 46, 11));

        // Running 200 simulated idle frames must keep raw intact and yield identical output
        for _ in 0..200 {
            let out = post_process_sampled_leds(&raw, true, 17, 2);
            assert_eq!(out, expected_first);
        }
    }
}
