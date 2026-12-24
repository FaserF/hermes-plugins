//! GPU DXGI Desktop Duplication screen border sampler.

use gamakay_protocol::Rgb;
use tracing::{debug, info};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
use windows::Win32::Graphics::Direct3D11::{
    D3D11_CPU_ACCESS_READ, D3D11_MAP_READ, D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION,
    D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING, D3D11CreateDevice, ID3D11Device,
    ID3D11DeviceContext, ID3D11Resource, ID3D11Texture2D,
};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, DXGI_OUTDUPL_FRAME_INFO, IDXGIFactory1, IDXGIOutput1,
    IDXGIOutputDuplication, IDXGIResource,
};
use windows::core::Interface;

use super::viewport::{ActiveViewport, BorderTracker};

pub(super) struct DxgiScreenCapture {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    duplication: IDXGIOutputDuplication,
    staging: Option<(ID3D11Texture2D, u32, u32)>,
    border_tracker: BorderTracker,
}

impl DxgiScreenCapture {
    pub(super) fn try_new() -> Option<Self> {
        unsafe {
            let factory: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
            let mut i = 0;
            while let Ok(adapter) = factory.EnumAdapters1(i) {
                let mut j = 0;
                while let Ok(output) = adapter.EnumOutputs(j) {
                    if let Ok(desc) = output.GetDesc()
                        && desc.AttachedToDesktop.as_bool()
                    {
                        let mut device: Option<ID3D11Device> = None;
                        let mut context: Option<ID3D11DeviceContext> = None;
                        if D3D11CreateDevice(
                            &adapter,
                            D3D_DRIVER_TYPE_UNKNOWN,
                            Default::default(),
                            Default::default(),
                            None,
                            D3D11_SDK_VERSION,
                            Some(&mut device),
                            None,
                            Some(&mut context),
                        )
                        .is_ok()
                            && let Some(device) = device
                            && let Some(context) = context
                            && let Ok(output1) = output.cast::<IDXGIOutput1>()
                        {
                            match output1.DuplicateOutput(&device) {
                                Ok(duplication) => {
                                    info!(
                                        adapter = i,
                                        output = j,
                                        "DXGI Desktop Duplication initialized"
                                    );
                                    return Some(Self {
                                        device,
                                        context,
                                        duplication,
                                        staging: None,
                                        border_tracker: BorderTracker::default(),
                                    });
                                }
                                Err(e) => {
                                    warn!(adapter = i, output = j, error = %e, "DXGI DuplicateOutput failed; using GDI StretchBlt fallback");
                                }
                            }
                        }
                    }
                    j += 1;
                }
                i += 1;
            }
            None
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
        unsafe {
            let mut frame_info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut desktop_res: Option<IDXGIResource> = None;
            let res = self
                .duplication
                .AcquireNextFrame(16, &mut frame_info, &mut desktop_res);
            if let Err(ref e) = res {
                // If timeout (0x887A0027 DXGI_ERROR_WAIT_TIMEOUT), screen didn't change: retain previous colors
                if e.code().0 == 0x887A0027u32 as i32 {
                    return true;
                }
                return false;
            }

            let Some(res) = desktop_res else {
                let _ = self.duplication.ReleaseFrame();
                return true;
            };

            // If LastPresentTime == 0, only the pointer/cursor changed (no new desktop image was presented).
            // Retain the previous LED colors instead of sampling a potentially unpresented/blank surface.
            if frame_info.LastPresentTime == 0 {
                let _ = self.duplication.ReleaseFrame();
                return true;
            }

            let mut captured = false;
            if let Ok(src_tex) = res.cast::<ID3D11Texture2D>() {
                let mut desc = D3D11_TEXTURE2D_DESC::default();
                src_tex.GetDesc(&mut desc);
                let w = desc.Width.max(1);
                let h = desc.Height.max(1);

                let recreate = self
                    .staging
                    .as_ref()
                    .is_none_or(|(_, sw, sh)| *sw != w || *sh != h);
                if recreate {
                    info!(
                        width = w,
                        height = h,
                        dxgi_format = desc.Format.0,
                        "DXGI staging texture created"
                    );
                    let mut st_desc = desc;
                    st_desc.Usage = D3D11_USAGE_STAGING;
                    st_desc.BindFlags = 0;
                    st_desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                    st_desc.MiscFlags = 0;
                    let mut tex_out: Option<ID3D11Texture2D> = None;
                    if self
                        .device
                        .CreateTexture2D(&st_desc, None, Some(&mut tex_out))
                        .is_ok()
                        && let Some(t) = tex_out
                    {
                        self.staging = Some((t, w, h));
                    }
                }

                if let Some((ref staging_tex, sw, sh)) = self.staging
                    && let (Ok(dst_res), Ok(src_res)) = (
                        staging_tex.cast::<ID3D11Resource>(),
                        src_tex.cast::<ID3D11Resource>(),
                    )
                {
                    self.context.CopyResource(&dst_res, &src_res);
                    let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                    if self
                        .context
                        .Map(&dst_res, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                        .is_ok()
                    {
                        let ptr = mapped.pData as *const u8;
                        let pitch = mapped.RowPitch as usize;
                        let smooth_vp = if black_bar_removal {
                            let raw_vp =
                                detect_active_viewport(ptr, pitch, sw as usize, sh as usize);
                            self.border_tracker.update(raw_vp, sw as usize, sh as usize)
                        } else {
                            ActiveViewport {
                                left: 0,
                                top: 0,
                                right: sw as usize,
                                bottom: sh as usize,
                            }
                        };

                        sample_display_edges_with_viewport(
                            ptr,
                            pitch,
                            sw as usize,
                            sh as usize,
                            smooth_vp,
                            left_count,
                            top_count,
                            right_count,
                            out_leds,
                            out_desk_glow,
                        );

                        self.context.Unmap(&dst_res, 0);
                        captured = true;
                    }
                }
            }

            let _ = self.duplication.ReleaseFrame();
            captured
        }
    }
}

/// Reliable Win32 GDI `StretchBlt` downscaled screen capture fallback (`320×90` BGRA DIB).
/// Works across all Windows 11 sessions even when DXGI `DuplicateOutput` is unavailable.
