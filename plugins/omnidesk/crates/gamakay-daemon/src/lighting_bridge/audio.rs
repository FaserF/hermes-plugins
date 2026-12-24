//! WASAPI system audio loopback visualizer for reactive keyboard RGB.

use super::*;

pub(crate) struct WasapiAudioVisualizer {
    capture: IAudioCaptureClient,
    channels: usize,
    is_float: bool,
    band_levels: [f32; 16],
}

impl WasapiAudioVisualizer {
    pub(crate) fn try_new() -> Option<Self> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let endpoint = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
            let client: IAudioClient = endpoint.Activate(CLSCTX_ALL, None).ok()?;
            let mix_ptr = client.GetMixFormat().ok()?;
            let channels = usize::from((*mix_ptr).nChannels).max(1);
            let bits = (*mix_ptr).wBitsPerSample;
            let is_float = bits == 32;

            let init_ok = client
                .Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_LOOPBACK,
                    200_000, // 20 ms
                    0,
                    mix_ptr,
                    None,
                )
                .is_ok();
            CoTaskMemFree(Some(mix_ptr as *const _));
            if !init_ok {
                return None;
            }
            let capture: IAudioCaptureClient = client.GetService().ok()?;
            client.Start().ok()?;

            Some(Self {
                capture,
                channels,
                is_float,
                band_levels: [0.0; 16],
            })
        }
    }

    pub(super) fn render_frame(&mut self, t_sec: f32) -> [Rgb; RGB_STREAM_SLOTS] {
        // Decay existing bands smoothly
        for b in &mut self.band_levels {
            *b *= 0.84;
        }

        unsafe {
            while let Ok(pkt_frames) = self.capture.GetNextPacketSize() {
                if pkt_frames == 0 {
                    break;
                }
                let mut data_ptr = std::ptr::null_mut();
                let mut num_frames = 0u32;
                let mut flags = 0u32;
                if self
                    .capture
                    .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                    .is_err()
                {
                    break;
                }
                if self.is_float && !data_ptr.is_null() && num_frames > 0 {
                    let samples = std::slice::from_raw_parts(
                        data_ptr as *const f32,
                        (num_frames as usize) * self.channels,
                    );
                    let chunk_size = (samples.len() / 16).max(1);
                    for (band, chunk) in samples.chunks(chunk_size).take(16).enumerate() {
                        let rms =
                            (chunk.iter().map(|s| s * s).sum::<f32>() / chunk.len() as f32).sqrt();
                        let boosted = (rms * 5.5).min(1.0);
                        if boosted > self.band_levels[band] {
                            self.band_levels[band] = boosted;
                        }
                    }
                }
                let _ = self.capture.ReleaseBuffer(num_frames);
            }
        }

        let mut out = [Rgb::BLACK; RGB_STREAM_SLOTS];
        for k in &TK75_ISO_KEYS {
            if k.kind != KeyKind::Key {
                continue;
            }
            let slot = usize::from(k.matrix_slot);
            if slot >= RGB_STREAM_SLOTS {
                continue;
            }
            let col = (((k.x_um as usize) * 16) / (CHASSIS_WIDTH_UM as usize)).min(15);
            let row_from_bottom = 1.0 - (k.y_um as f32 / CHASSIS_HEIGHT_UM as f32);
            let level = self.band_levels[col];
            if level >= row_from_bottom * 0.92 {
                let hue = (col as f32 / 16.0) * TAU + t_sec * 0.7;
                let c = Rgb::new(
                    ((hue.sin() * 0.5 + 0.5) * 255.0) as u8,
                    (((hue + 2.1).sin() * 0.5 + 0.5) * 255.0) as u8,
                    (((hue + 4.2).sin() * 0.5 + 0.5) * 255.0) as u8,
                );
                out[slot] = c;
            } else {
                out[slot] = Rgb::new(4, 8, 18);
            }
        }
        out
    }

    pub(crate) fn sample_bands(&mut self, t_sec: f32) -> [f32; 16] {
        let _ = self.render_frame(t_sec);
        self.band_levels
    }
}
