//! Structured Home Assistant / Desktop Notification Card renderer for `128×128` TFT.

use super::*;

/// Structured Home Assistant / Desktop Notification Card rendered to `128×128` pixels.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScreenCard {
    pub title: String,
    pub value: String,
    pub subtitle: String,
    pub footer: String,
    pub accent_color: Rgb,
    pub bg_color: Rgb,
}

impl Default for ScreenCard {
    fn default() -> Self {
        Self {
            title: String::from("HOME ASSISTANT"),
            value: String::from("OK"),
            subtitle: String::new(),
            footer: String::from("TK75 HE V2"),
            accent_color: Rgb::new(0, 190, 255),
            bg_color: Rgb::new(14, 18, 28),
        }
    }
}

impl ScreenCard {
    /// Create a high-contrast, crystal-clear 128×128 Clock Card with configurable German date format.
    pub fn clock_card(ts: &RtcTimestamp, date_format: &str) -> Self {
        let date_str = ts.format_date(date_format);
        let time_str = format!("{:02}:{:02}", ts.hour, ts.minute);
        Self {
            title: String::from("GamaKay TK75"),
            value: time_str,
            subtitle: date_str,
            footer: String::from("gaming-pc • DE"),
            accent_color: Rgb::new(0, 190, 255),
            bg_color: Rgb::new(12, 14, 20),
        }
    }

    /// Render the card into a `128×128` RGBA image (using system Segoe UI / DejaVu if present,
    /// or the built-in crisp pixel glyph engine as deterministic fallback).
    pub fn render_image(&self) -> RgbaImage {
        let mut canvas = RgbaImage::from_pixel(
            TFT_WIDTH,
            TFT_HEIGHT,
            Rgba([self.bg_color.r, self.bg_color.g, self.bg_color.b, 255]),
        );

        // Top accent banner (24 px tall)
        for y in 0..24 {
            for x in 0..TFT_WIDTH {
                canvas.put_pixel(
                    x,
                    y,
                    Rgba([
                        self.accent_color.r,
                        self.accent_color.g,
                        self.accent_color.b,
                        255,
                    ]),
                );
            }
        }
        // Subtle border & footer divider
        let border = Rgba([
            self.accent_color.r / 2,
            self.accent_color.g / 2,
            self.accent_color.b / 2,
            255,
        ]);
        for x in 0..TFT_WIDTH {
            canvas.put_pixel(x, 0, border);
            canvas.put_pixel(x, TFT_HEIGHT - 1, border);
            canvas.put_pixel(x, 106, border);
        }
        for y in 0..TFT_HEIGHT {
            canvas.put_pixel(0, y, border);
            canvas.put_pixel(TFT_WIDTH - 1, y, border);
        }

        if let Some(font) = try_load_system_font() {
            draw_ttf_text(
                &mut canvas,
                &font,
                &self.title,
                6,
                4,
                15.0,
                Rgba([10, 12, 18, 255]),
            );
            draw_ttf_text(
                &mut canvas,
                &font,
                &self.value,
                8,
                36,
                28.0,
                Rgba([255, 255, 255, 255]),
            );
            if !self.subtitle.is_empty() {
                draw_ttf_text(
                    &mut canvas,
                    &font,
                    &self.subtitle,
                    8,
                    76,
                    15.0,
                    Rgba([190, 205, 225, 255]),
                );
            }
            if !self.footer.is_empty() {
                draw_ttf_text(
                    &mut canvas,
                    &font,
                    &self.footer,
                    8,
                    110,
                    13.0,
                    Rgba([130, 150, 175, 255]),
                );
            }
        } else {
            draw_bitmap_text(&mut canvas, &self.title, 6, 8, 1, Rgba([10, 12, 18, 255]));
            draw_bitmap_text(
                &mut canvas,
                &self.value,
                8,
                44,
                2,
                Rgba([255, 255, 255, 255]),
            );
            draw_bitmap_text(
                &mut canvas,
                &self.subtitle,
                8,
                80,
                1,
                Rgba([190, 205, 225, 255]),
            );
            draw_bitmap_text(
                &mut canvas,
                &self.footer,
                8,
                112,
                1,
                Rgba([130, 150, 175, 255]),
            );
        }

        canvas
    }

    /// Render directly to a `32,768`-byte Big-Endian `RGB565` buffer ready for `Opcode 0x25` with `ScreenOrientation::Normal`.
    pub fn render_rgb565(&self) -> [u8; TFT_RGB565_FRAME_BYTES] {
        self.render_rgb565_oriented(ScreenOrientation::Normal)
    }

    /// Render directly to a `32,768`-byte Big-Endian `RGB565` buffer with configurable display orientation.
    pub fn render_rgb565_oriented(
        &self,
        orientation: ScreenOrientation,
    ) -> [u8; TFT_RGB565_FRAME_BYTES] {
        let img = DynamicImage::ImageRgba8(self.render_image());
        encode_image_to_rgb565_oriented(&img, orientation)
    }

    /// Encode the `128×128` card as an in-memory PNG matching the exact oriented pixel layout.
    pub fn render_png_bytes(&self, orientation: ScreenOrientation) -> Result<Vec<u8>> {
        let base = DynamicImage::ImageRgba8(self.render_image());
        let oriented = match orientation {
            ScreenOrientation::Rotate90 => base.rotate90(),
            ScreenOrientation::Rotate180 => base.rotate180(),
            ScreenOrientation::Rotate270 => base.rotate270(),
            _ => base,
        };
        let mut cursor = std::io::Cursor::new(Vec::new());
        oriented
            .write_to(&mut cursor, image::ImageFormat::Png)
            .map_err(|e| ProtocolError::ScreenError(e.to_string()))?;
        Ok(cursor.into_inner())
    }

    /// Save a PNG preview of the `128×128` card to disk.
    pub fn save_png_preview(&self, path: impl AsRef<Path>) -> Result<()> {
        self.render_image()
            .save(path)
            .map_err(|e| ProtocolError::ScreenError(e.to_string()))
    }
}

fn try_load_system_font() -> Option<FontArc> {
    let candidates = [
        "C:/Windows/Fonts/seguisb.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ];
    for p in candidates {
        if let Ok(bytes) = std::fs::read(p)
            && let Ok(font) = FontArc::try_from_vec(bytes)
        {
            return Some(font);
        }
    }
    None
}

fn draw_ttf_text(
    canvas: &mut RgbaImage,
    font: &FontArc,
    text: &str,
    x_start: i32,
    y_start: i32,
    px: f32,
    color: Rgba<u8>,
) {
    let scaled = font.as_scaled(PxScale::from(px));
    let mut caret_x = x_start as f32;
    let baseline_y = y_start as f32 + scaled.ascent();

    for ch in text.chars() {
        let glyph_id = scaled.glyph_id(ch);
        let glyph = glyph_id
            .with_scale_and_position(PxScale::from(px), ab_glyph::point(caret_x, baseline_y));
        caret_x += scaled.h_advance(glyph_id);
        if caret_x > (TFT_WIDTH as f32 - 4.0) {
            break;
        }
        if let Some(outlined) = font.outline_glyph(glyph) {
            let bounds = outlined.px_bounds();
            outlined.draw(|gx, gy, cov| {
                if cov < 0.15 {
                    return;
                }
                let px_x = bounds.min.x as i32 + gx as i32;
                let px_y = bounds.min.y as i32 + gy as i32;
                if px_x >= 0 && px_x < TFT_WIDTH as i32 && px_y >= 0 && px_y < TFT_HEIGHT as i32 {
                    let bg = canvas.get_pixel(px_x as u32, px_y as u32);
                    let blend = |fg_c: u8, bg_c: u8| -> u8 {
                        ((fg_c as f32) * cov + (bg_c as f32) * (1.0 - cov)).round() as u8
                    };
                    canvas.put_pixel(
                        px_x as u32,
                        px_y as u32,
                        Rgba([
                            blend(color[0], bg[0]),
                            blend(color[1], bg[1]),
                            blend(color[2], bg[2]),
                            255,
                        ]),
                    );
                }
            });
        }
    }
}

fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch.to_ascii_uppercase() {
        'A' => [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'B' => [0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E],
        'C' => [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E],
        'D' => [0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C],
        'E' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
        'F' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
        'G' => [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
        'H' => [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'I' => [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
        'J' => [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0C],
        'K' => [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
        'L' => [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
        'M' => [0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11],
        'N' => [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
        'O' => [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'P' => [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
        'Q' => [0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D],
        'R' => [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
        'S' => [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
        'T' => [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
        'U' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'V' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04],
        'W' => [0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11],
        'X' => [0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11],
        'Y' => [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04],
        'Z' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F],
        '0' => [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
        '1' => [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
        '2' => [0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F],
        '3' => [0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E],
        '4' => [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
        '5' => [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
        '6' => [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E],
        '7' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
        '8' => [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
        '9' => [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
        ':' => [0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00],
        '.' => [0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C],
        '-' => [0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00],
        '%' => [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
        '/' => [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
        '!' => [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
        ' ' => [0; 7],
        _ => [0x0E, 0x11, 0x02, 0x04, 0x04, 0x00, 0x04],
    }
}

fn draw_bitmap_text(
    canvas: &mut RgbaImage,
    text: &str,
    x_start: u32,
    y_start: u32,
    scale: u32,
    color: Rgba<u8>,
) {
    let mut cx = x_start;
    for ch in text.chars() {
        let rows = glyph_5x7(ch);
        for (ry, &mask) in rows.iter().enumerate() {
            for rx in 0..5u32 {
                if (mask & (1 << (4 - rx))) != 0 {
                    for sy in 0..scale {
                        for sx in 0..scale {
                            let px = cx + rx * scale + sx;
                            let py = y_start + (ry as u32) * scale + sy;
                            if px < TFT_WIDTH && py < TFT_HEIGHT {
                                canvas.put_pixel(px, py, color);
                            }
                        }
                    }
                }
            }
        }
        cx += 6 * scale;
        if cx + 5 * scale >= TFT_WIDTH {
            break;
        }
    }
}
