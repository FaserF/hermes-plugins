//! Active viewport geometry detection and black-bar border tracking.

use gamakay_protocol::Rgb;

pub struct ActiveViewport {
    pub left: usize,
    pub top: usize,
    pub right: usize,
    pub bottom: usize,
}

/// Detect active non-black image bounds (Prismatik-style independent 4-edge black-bar removal).
///
/// # Safety
/// `ptr` must be valid for reads up to `h * pitch` bytes.
pub unsafe fn detect_active_viewport(
    ptr: *const u8,
    pitch: usize,
    w: usize,
    h: usize,
) -> ActiveViewport {
    if w < 16 || h < 16 {
        return ActiveViewport {
            left: 0,
            top: 0,
            right: w,
            bottom: h,
        };
    }

    let is_lit = |x: usize, y: usize| -> bool {
        let off = y * pitch + x * 4;
        unsafe {
            let b = *ptr.add(off);
            let g = *ptr.add(off + 1);
            let r = *ptr.add(off + 2);
            r.max(g).max(b) > 18
        }
    };

    let probes = [0.12f32, 0.21, 0.30, 0.40, 0.50, 0.60, 0.70, 0.79, 0.88];
    let max_y_scan = (h * 26) / 100;
    let max_x_scan = (w * 26) / 100;

    let mut top = 0usize;
    let mut y = 0usize;
    while y < max_y_scan {
        let hits = probes
            .iter()
            .filter(|&&p| is_lit(((w as f32 * p) as usize).min(w - 1), y))
            .count();
        if hits >= 5 {
            top = y;
            break;
        }
        y += 2;
    }
    if y >= max_y_scan {
        top = 0;
    }

    let mut bottom = h;
    let mut yb = h - 1;
    let min_yb = h.saturating_sub(max_y_scan);
    while yb > min_yb {
        let hits = probes
            .iter()
            .filter(|&&p| is_lit(((w as f32 * p) as usize).min(w - 1), yb))
            .count();
        if hits >= 5 {
            bottom = yb + 1;
            break;
        }
        yb = yb.saturating_sub(2);
    }
    if yb <= min_yb {
        bottom = h;
    }

    let mut left = 0usize;
    let mut x = 0usize;
    while x < max_x_scan {
        let hits = probes
            .iter()
            .filter(|&&p| is_lit(x, ((h as f32 * p) as usize).min(h - 1)))
            .count();
        if hits >= 5 {
            left = x;
            break;
        }
        x += 2;
    }
    if x >= max_x_scan {
        left = 0;
    }

    let mut right = w;
    let mut xr = w - 1;
    let min_xr = w.saturating_sub(max_x_scan);
    while xr > min_xr {
        let hits = probes
            .iter()
            .filter(|&&p| is_lit(xr, ((h as f32 * p) as usize).min(h - 1)))
            .count();
        if hits >= 5 {
            right = xr + 1;
            break;
        }
        xr = xr.saturating_sub(2);
    }
    if xr <= min_xr {
        right = w;
    }

    // Snap tiny (< 2%) margins to edge, and guard against mostly-black screens (e.g. boot/restart spinner)
    if top < h / 50 {
        top = 0;
    }
    if h.saturating_sub(bottom) < h / 50 {
        bottom = h;
    }
    if left < w / 50 {
        left = 0;
    }
    if w.saturating_sub(right) < w / 50 {
        right = w;
    }
    if right <= left + (w * 52) / 100 || bottom <= top + (h * 48) / 100 {
        return ActiveViewport {
            left: 0,
            top: 0,
            right: w,
            bottom: h,
        };
    }

    ActiveViewport {
        left,
        top,
        right,
        bottom,
    }
}

/// Sample monitor border zones and bottom desk-glow region from mapped screen BGRA memory
/// using Prismatik-style rectangular area averaging inside the active viewport.
///
/// # Safety
/// `ptr` must be valid for reads up to `h * pitch` bytes.
#[allow(clippy::too_many_arguments)]
pub unsafe fn sample_display_edges_and_desk_glow(
    ptr: *const u8,
    pitch: usize,
    w: usize,
    h: usize,
    left_count: usize,
    top_count: usize,
    right_count: usize,
    out_leds: &mut [Rgb],
    out_desk_glow: &mut [Rgb; 16],
) {
    let vp = unsafe { detect_active_viewport(ptr, pitch, w, h) };
    unsafe {
        sample_display_edges_with_viewport(
            ptr,
            pitch,
            w,
            h,
            vp,
            left_count,
            top_count,
            right_count,
            out_leds,
            out_desk_glow,
        );
    }
}

/// Sample rectangular edge zones using an explicit active viewport.
///
/// # Safety
/// `ptr` must be valid for reads up to `h * pitch` bytes.
#[allow(clippy::too_many_arguments)]
pub unsafe fn sample_display_edges_with_viewport(
    ptr: *const u8,
    pitch: usize,
    w: usize,
    h: usize,
    vp: ActiveViewport,
    left_count: usize,
    top_count: usize,
    right_count: usize,
    out_leds: &mut [Rgb],
    out_desk_glow: &mut [Rgb; 16],
) {
    if w == 0 || h == 0 || out_leds.is_empty() {
        return;
    }

    let vp_l = vp.left.min(w - 1);
    let vp_r = vp.right.clamp(vp_l + 1, w);
    let vp_t = vp.top.min(h - 1);
    let vp_b = vp.bottom.clamp(vp_t + 1, h);
    let aw = vp_r - vp_l;
    let ah = vp_b - vp_t;

    let sample_rect_avg = |x0: usize, y0: usize, x1: usize, y1: usize| -> Rgb {
        let sx0 = x0.min(w - 1);
        let sy0 = y0.min(h - 1);
        let sx1 = x1.clamp(sx0 + 1, w);
        let sy1 = y1.clamp(sy0 + 1, h);
        let step_x = ((sx1 - sx0) / 10).max(1);
        let step_y = ((sy1 - sy0) / 10).max(1);

        // Philips Ambilight Vivid Chroma-Weighted Sampling:
        // Saturated edge colors get up to 4x weight vs dull grey/black/white background pixels.
        let mut sum_r = 0u64;
        let mut sum_g = 0u64;
        let mut sum_b = 0u64;
        let mut weight_sum = 0u64;

        let mut y = sy0;
        while y < sy1 {
            let row_off = y * pitch;
            let mut x = sx0;
            while x < sx1 {
                let off = row_off + x * 4;
                let (b, g, r) = unsafe {
                    (
                        u32::from(*ptr.add(off)),
                        u32::from(*ptr.add(off + 1)),
                        u32::from(*ptr.add(off + 2)),
                    )
                };
                let max_c = r.max(g).max(b);
                let min_c = r.min(g).min(b);
                let chroma = max_c - min_c;
                let weight = u64::from(1 + (chroma * 3) / 255);
                sum_r += u64::from(r) * weight;
                sum_g += u64::from(g) * weight;
                sum_b += u64::from(b) * weight;
                weight_sum += weight;
                x += step_x;
            }
            y += step_y;
        }

        let r = sum_r.checked_div(weight_sum).unwrap_or(0) as u8;
        let g = sum_g.checked_div(weight_sum).unwrap_or(0) as u8;
        let b = sum_b.checked_div(weight_sum).unwrap_or(0) as u8;

        if r <= 6 && g <= 6 && b <= 6 {
            Rgb::BLACK
        } else {
            Rgb::new(r, g, b)
        }
    };

    let depth_x = (aw / 10).max(8);
    let depth_y = (ah / 10).max(8);
    let mut led_idx = 0;

    // 1. Left LEDs (bottom to top)
    for i in 0..left_count {
        if led_idx >= out_leds.len() {
            break;
        }
        let y_bot = vp_b - (i * ah) / left_count.max(1);
        let y_top = vp_b - ((i + 1) * ah) / left_count.max(1);
        out_leds[led_idx] = sample_rect_avg(vp_l, y_top, vp_l + depth_x, y_bot);
        led_idx += 1;
    }

    // 2. Top LEDs (left to right)
    for i in 0..top_count {
        if led_idx >= out_leds.len() {
            break;
        }
        let x0 = vp_l + (i * aw) / top_count.max(1);
        let x1 = vp_l + ((i + 1) * aw) / top_count.max(1);
        out_leds[led_idx] = sample_rect_avg(x0, vp_t, x1, vp_t + depth_y);
        led_idx += 1;
    }

    // 3. Right LEDs (top to bottom)
    for i in 0..right_count {
        if led_idx >= out_leds.len() {
            break;
        }
        let y0 = vp_t + (i * ah) / right_count.max(1);
        let y1 = vp_t + ((i + 1) * ah) / right_count.max(1);
        out_leds[led_idx] = sample_rect_avg(vp_r.saturating_sub(depth_x), y0, vp_r, y1);
        led_idx += 1;
    }

    // 4. Desk Glow (16 rectangular columns along bottom screen area, skipping thin bottom taskbar)
    let glow_y1 = if ah >= 120 {
        vp_b.saturating_sub((ah * 4) / 100)
    } else {
        vp_b
    };
    let glow_y0 = if ah >= 120 {
        vp_b.saturating_sub((ah * 18) / 100).min(glow_y1.saturating_sub(8))
    } else {
        vp_b.saturating_sub(depth_y)
    };
    for (col, out_px) in out_desk_glow.iter_mut().enumerate() {
        let x0 = vp_l + (col * aw) / 16;
        let x1 = vp_l + ((col + 1) * aw) / 16;
        *out_px = sample_rect_avg(x0, glow_y0, x1, glow_y1);
    }
}

/// Smooth temporal tracker for Prismatik-style black-bar viewport bounds.
#[derive(Default)]
pub(super) struct BorderTracker {
    current: Option<[f32; 4]>,
    shrink_hold: [u8; 4],
}

impl BorderTracker {
    pub(super) fn update(&mut self, detected: ActiveViewport, w: usize, h: usize) -> ActiveViewport {
        const SHRINK_DEBOUNCE_FRAMES: u8 = 10;
        let target = [
            detected.left as f32,
            detected.top as f32,
            detected.right as f32,
            detected.bottom as f32,
        ];
        let cur = match self.current {
            Some(mut c) => {
                // Fast expansion when content reaches edges; debounced smooth shrink when entering black bars
                for idx in 0..4 {
                    let is_expanding = if idx < 2 {
                        target[idx] < c[idx] - 2.0
                    } else {
                        target[idx] > c[idx] + 2.0
                    };
                    let is_shrinking = if idx < 2 {
                        target[idx] > c[idx] + 2.0
                    } else {
                        target[idx] < c[idx] - 2.0
                    };

                    if is_expanding {
                        self.shrink_hold[idx] = 0;
                        c[idx] += 0.45 * (target[idx] - c[idx]);
                    } else if is_shrinking {
                        self.shrink_hold[idx] = self.shrink_hold[idx].saturating_add(1);
                        if self.shrink_hold[idx] >= SHRINK_DEBOUNCE_FRAMES {
                            c[idx] += 0.16 * (target[idx] - c[idx]);
                        }
                    } else {
                        self.shrink_hold[idx] = 0;
                        c[idx] += 0.25 * (target[idx] - c[idx]);
                    }
                }
                c
            }
            None => target,
        };
        self.current = Some(cur);
        ActiveViewport {
            left: (cur[0].round() as usize).min(w.saturating_sub(1)),
            top: (cur[1].round() as usize).min(h.saturating_sub(1)),
            right: (cur[2].round() as usize).clamp(1, w),
            bottom: (cur[3].round() as usize).clamp(1, h),
        }
    }
}

/// GPU Desktop Duplication DXGI capture engine for high-speed screen sampling.
