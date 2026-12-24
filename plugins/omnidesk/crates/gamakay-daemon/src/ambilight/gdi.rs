//! GDI fallback screen sampler for non-DXGI environments.

use gamakay_protocol::Rgb;
use tracing::debug;

use super::viewport::{ActiveViewport, BorderTracker};

pub(super) struct GdiScreenCapture {
    w: usize,
    h: usize,
    bits: *mut u8,
    mem_dc: windows::Win32::Graphics::Gdi::HDC,
    bmp: windows::Win32::Graphics::Gdi::HBITMAP,
    border_tracker: BorderTracker,
}

unsafe impl Send for GdiScreenCapture {}

impl GdiScreenCapture {
    fn is_secure_desktop_active(&self) -> bool {
        is_secure_desktop_active()
    }
    pub(super) fn try_new() -> Option<Self> {
        use windows::Win32::Graphics::Gdi::{
            BI_RGB, BITMAPINFO, BITMAPINFOHEADER, COLORONCOLOR, CreateCompatibleDC,
            CreateDIBSection, DIB_RGB_COLORS, DeleteDC, GetDC, ReleaseDC, SelectObject,
            SetStretchBltMode,
        };
        unsafe {
            let w = 320usize;
            let h = 90usize;
            let screen_dc = GetDC(None);
            if screen_dc.is_invalid() {
                return None;
            }
            let mem_dc = CreateCompatibleDC(Some(screen_dc));
            if mem_dc.is_invalid() {
                ReleaseDC(None, screen_dc);
                return None;
            }
            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w as i32,
                    biHeight: -(h as i32), // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
            let bmp = match CreateDIBSection(
                Some(mem_dc),
                &bmi,
                DIB_RGB_COLORS,
                &mut bits_ptr,
                None,
                0,
            ) {
                Ok(b) if !b.is_invalid() && !bits_ptr.is_null() => b,
                _ => {
                    let _ = DeleteDC(mem_dc);
                    ReleaseDC(None, screen_dc);
                    return None;
                }
            };
            SelectObject(mem_dc, bmp.into());
            SetStretchBltMode(mem_dc, COLORONCOLOR);
            ReleaseDC(None, screen_dc);
            info!("GDI StretchBlt screen capture (320x90) initialized as fallback");
            Some(Self {
                w,
                h,
                bits: bits_ptr as *mut u8,
                mem_dc,
                bmp,
                border_tracker: BorderTracker::default(),
            })
        }
    }

    pub(super) fn capture_edges_and_glow(
        &mut self,
        left_count: usize,
        top_count: usize,
        right_count: usize,
        out_leds: &mut [Rgb],
        out_desk_glow: &mut [Rgb; 16],
        black_bar_removal: bool,
    ) -> bool {
        if self.is_secure_desktop_active() {
            return false;
        }
        use windows::Win32::Graphics::Gdi::{GetDC, ReleaseDC, SRCCOPY, StretchBlt};
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};
        unsafe {
            let sw = GetSystemMetrics(SM_CXSCREEN).max(1);
            let sh = GetSystemMetrics(SM_CYSCREEN).max(1);
            let screen_dc = GetDC(None);
            if screen_dc.is_invalid() {
                return false;
            }
            let ok = StretchBlt(
                self.mem_dc,
                0,
                0,
                self.w as i32,
                self.h as i32,
                Some(screen_dc),
                0,
                0,
                sw,
                sh,
                SRCCOPY,
            )
            .as_bool();
            ReleaseDC(None, screen_dc);
            if !ok {
                return false;
            }

            let pitch = self.w * 4;
            let smooth_vp = if black_bar_removal {
                let raw_vp = detect_active_viewport(self.bits, pitch, self.w, self.h);
                self.border_tracker.update(raw_vp, self.w, self.h)
            } else {
                ActiveViewport {
                    left: 0,
                    top: 0,
                    right: self.w,
                    bottom: self.h,
                }
            };

            sample_display_edges_with_viewport(
                self.bits,
                pitch,
                self.w,
                self.h,
                smooth_vp,
                left_count,
                top_count,
                right_count,
                out_leds,
                out_desk_glow,
            );
            true
        }
    }
}

impl Drop for GdiScreenCapture {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Graphics::Gdi::DeleteObject(self.bmp.into());
            let _ = windows::Win32::Graphics::Gdi::DeleteDC(self.mem_dc);
        }
    }
}

/// Adalight serial port streamer for WS2812B.
