//! High-speed USB serial Adalight/WS2812B frame streamer.

use std::io::Write;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use gamakay_protocol::Rgb;
use serialport::SerialPort;
use tracing::{debug, info, warn};

pub struct AdalightStreamer {
    port_name: String,
    baud_rate: u32,
    led_count: usize,
    color_order: String,
    port: Option<Box<dyn SerialPort>>,
    last_connect_try: Instant,
    warmup_until: Instant,
    last_tx_frame: Vec<u8>,
    last_tx_time: Instant,
}

impl AdalightStreamer {
    pub fn new(port_name: &str, baud_rate: u32, led_count: usize, color_order: &str) -> Self {
        Self {
            port_name: port_name.to_string(),
            baud_rate,
            led_count,
            color_order: color_order.to_ascii_uppercase(),
            port: None,
            last_connect_try: Instant::now() - Duration::from_secs(10),
            warmup_until: Instant::now(),
            last_tx_frame: Vec::new(),
            last_tx_time: Instant::now() - Duration::from_secs(1),
        }
    }

    pub fn try_connect(&mut self) -> Result<()> {
        if self.last_connect_try.elapsed() < Duration::from_secs(3) {
            return Err(anyhow::anyhow!("Connection attempt throttled"));
        }
        self.last_connect_try = Instant::now();

        debug!(
            "Connecting to Ambilight serial port {} at {} baud...",
            self.port_name, self.baud_rate
        );
        let mut port = serialport::new(&self.port_name, self.baud_rate)
            .timeout(Duration::from_millis(150))
            .open()
            .with_context(|| format!("Failed to open serial port {}", self.port_name))?;
        let _ = port.write_data_terminal_ready(false);
        let _ = port.write_request_to_send(false);
        self.port = Some(port);
        // Arduino Nano resets via DTR on serial open (~1.5s Optiboot bootloader);
        // wait before streaming Adalight/Odc packets so bootloader doesn't desync LEDs.
        self.warmup_until = Instant::now() + Duration::from_millis(1800);
        self.last_tx_frame.clear();
        info!(
            "Ambilight serial port {} connected successfully.",
            self.port_name
        );
        Ok(())
    }

    /// Encode and transmit a frame using the Adalight protocol.
    ///
    /// Header: `['A', 'd', 'a', hi, lo, check]`
    /// Checksum: `hi ^ lo ^ 0x55`
    pub fn send_frame(&mut self, leds: &[Rgb], brightness_pct: u8, gamma: f32) -> Result<()> {
        if self.port.is_none() && self.try_connect().is_err() {
            return Ok(());
        }
        if Instant::now() < self.warmup_until {
            return Ok(());
        }

        let num_leds = self.led_count.min(leds.len());
        let count_m1 = (num_leds.saturating_sub(1)) as u16;
        let hi = ((count_m1 >> 8) & 0xFF) as u8;
        let lo = (count_m1 & 0xFF) as u8;
        let check = hi ^ lo ^ 0x55;

        // Construct frame: 6 header bytes + (num_leds * 3) payload bytes
        let mut frame = Vec::with_capacity(6 + num_leds * 3);
        frame.extend_from_slice(&[b'A', b'd', b'a', hi, lo, check]);

        let b_scale = brightness_pct as f32 / 100.0;
        let g_exp = gamma.clamp(0.1, 10.0);

        for rgb in leds.iter().take(num_leds) {
            let r_lin = (rgb.r as f32 / 255.0).powf(g_exp) * b_scale;
            let g_lin = (rgb.g as f32 / 255.0).powf(g_exp) * b_scale;
            let b_lin = (rgb.b as f32 / 255.0).powf(g_exp) * b_scale;

            let r_out = (r_lin * 255.0).clamp(0.0, 255.0) as u8;
            let g_out = (g_lin * 255.0).clamp(0.0, 255.0) as u8;
            let b_out = (b_lin * 255.0).clamp(0.0, 255.0) as u8;

            match self.color_order.as_str() {
                "GRB" => frame.extend_from_slice(&[g_out, r_out, b_out]),
                "BRG" => frame.extend_from_slice(&[b_out, r_out, g_out]),
                "BGR" => frame.extend_from_slice(&[b_out, g_out, r_out]),
                "RBG" => frame.extend_from_slice(&[r_out, b_out, g_out]),
                _ => frame.extend_from_slice(&[r_out, g_out, b_out]),
            }
        }

        if frame == self.last_tx_frame && self.last_tx_time.elapsed() < Duration::from_millis(250) {
            return Ok(());
        }

        if let Some(ref mut p) = self.port
            && let Err(e) = p.write_all(&frame)
        {
            warn!("Ambilight serial write error: {e}. Reconnecting on next frame.");
            self.port = None;
            self.last_tx_frame.clear();
        } else if self.port.is_some() {
            self.last_tx_frame = frame;
            self.last_tx_time = Instant::now();
        }

        Ok(())
    }

    /// Transmit an OmniDesk Control (`Odc`) command packet to the Arduino firmware.
    pub fn send_odc(&mut self, cmd: u8, p1: u8, p2: u8, p3: u8) {
        if self.port.is_none() && self.try_connect().is_err() {
            return;
        }
        if Instant::now() < self.warmup_until {
            return;
        }
        let chk = cmd ^ p1 ^ p2 ^ p3 ^ 0xA5;
        let pkt = [b'O', b'd', b'c', cmd, p1, p2, p3, chk];
        if let Some(ref mut p) = self.port
            && let Err(e) = p.write_all(&pkt)
        {
            warn!("Ambilight Odc write error: {e}");
            self.port = None;
        }
    }
}

