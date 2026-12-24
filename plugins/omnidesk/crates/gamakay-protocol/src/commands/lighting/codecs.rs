//! Packet encoding and decoding for main RGB, side lightbar, user layers, and RAM sync (`0x0F`).

use super::*;

fn common_preset_color(low_nibble: u8) -> Option<Rgb> {
    match low_nibble {
        0 => Some(Rgb::from_u24(0xFF0000)),
        1 => Some(Rgb::from_u24(0xFF8000)),
        2 => Some(Rgb::from_u24(0xFFFF00)),
        3 => Some(Rgb::from_u24(0x00FF00)),
        4 => Some(Rgb::from_u24(0x00FFFF)),
        5 => Some(Rgb::from_u24(0x0000FF)),
        6 => Some(Rgb::from_u24(0xFF00FF)),
        _ => None,
    }
}

/// Encode `SET_LEDPARAM` (`0x07`) packet — MUST be sent with [`ChecksumKind::Bit8`].
pub fn encode_set_light_setting(cfg: &LightSetting) -> ([u8; 64], ChecksumKind) {
    let mut pkt = [0u8; 64];
    pkt[0] = CMD_SET_LEDPARAM;
    pkt[1] = cfg.effect as u8;
    pkt[2] = MAX_SPEED.saturating_sub(cfg.speed.min(MAX_SPEED));
    pkt[3] = cfg.brightness.min(4);

    let base_flag = if cfg.dazzle { FLAG_DAZZLE } else { FLAG_NORMAL };
    let music_flag = if cfg.dazzle { 0 } else { 4 };
    let mut flags = ((cfg.option & 0x0F) << 4) | base_flag;
    match cfg.effect {
        MainLightEffect::UserPicture => flags = (cfg.option & 0x0F) << 4,
        MainLightEffect::MusicFollow2 | MainLightEffect::MusicFollow3 => {
            flags = ((cfg.option & 0x0F) << 4) | music_flag;
        }
        MainLightEffect::ScreenColor => flags = 0,
        _ => {}
    }
    pkt[4] = flags;

    // Firmware white-balance clamp from 29ac6b74.js: 0xFFFFFF -> 16449530 (0xFAFFFA)
    let mut u24 = cfg.color.to_u24();
    if u24 == 0xFFFFFF {
        u24 = 16_449_530;
    }
    let c = Rgb::from_u24(u24);
    if cfg.effect == MainLightEffect::UserPicture {
        pkt[5] = 0;
        pkt[6] = 200;
        pkt[7] = 200;
    } else {
        pkt[5] = c.r;
        pkt[6] = c.g;
        pkt[7] = c.b;
    }
    (pkt, ChecksumKind::Bit8)
}

/// Decode `GET_LEDPARAM` (`0x87`) reply.
pub fn decode_get_light_setting(reply: &[u8; 64]) -> Result<LightSetting> {
    if reply[0] != CMD_GET_LEDPARAM {
        return Err(ProtocolError::OpcodeMismatch {
            expected: CMD_GET_LEDPARAM,
            actual: reply[0],
        });
    }
    let effect = MainLightEffect::from_id(reply[1]).unwrap_or(MainLightEffect::AlwaysOn);
    let speed = MAX_SPEED.saturating_sub(reply[2].min(MAX_SPEED));
    let brightness = reply[3];
    let option = reply[4] >> 4;
    let low = reply[4] & 0x0F;

    let mut u24 = Rgb::new(reply[5], reply[6], reply[7]).to_u24();
    if u24 == 16_449_530 {
        u24 = 0xFFFFFF;
    }
    let mut color = Rgb::from_u24(u24);
    if low != FLAG_DAZZLE
        && low != FLAG_NORMAL
        && let Some(preset) = common_preset_color(low)
    {
        color = preset;
    }
    let dazzle = match effect {
        MainLightEffect::MusicFollow2 | MainLightEffect::MusicFollow3 => low == 0,
        _ => low == FLAG_DAZZLE,
    };

    Ok(LightSetting {
        effect,
        speed,
        brightness,
        option,
        dazzle,
        color,
    })
}

/// Encode `SET_SLEDPARAM` (`0x08`) packet — MUST be sent with [`ChecksumKind::Bit8`].
pub fn encode_set_side_light_setting(cfg: &SideLightSetting) -> ([u8; 64], ChecksumKind) {
    let mut pkt = [0u8; 64];
    pkt[0] = CMD_SET_SLEDPARAM;
    pkt[1] = cfg.effect as u8;
    pkt[2] = MAX_SPEED.saturating_sub(cfg.speed.min(MAX_SPEED));
    pkt[3] = cfg.brightness.min(4);

    let base_flag = if cfg.dazzle { FLAG_DAZZLE } else { FLAG_NORMAL };
    let music_flag = if cfg.dazzle { 0 } else { 4 };
    let flags = match cfg.effect {
        SideLightEffect::Neon => FLAG_DAZZLE,
        SideLightEffect::MusicFollow2 => ((cfg.option & 0x0F) << 4) | music_flag,
        _ => ((cfg.option & 0x0F) << 4) | base_flag,
    };
    pkt[4] = flags;

    let mut u24 = cfg.color.to_u24();
    if u24 == 0xFFFFFF {
        u24 = 16_449_530;
    }
    let c = Rgb::from_u24(u24);
    pkt[5] = c.r;
    pkt[6] = c.g;
    pkt[7] = c.b;
    (pkt, ChecksumKind::Bit8)
}

/// Decode `GET_SLEDPARAM` (`0x88`) reply.
pub fn decode_get_side_light_setting(reply: &[u8; 64]) -> Result<SideLightSetting> {
    if reply[0] != CMD_GET_SLEDPARAM {
        return Err(ProtocolError::OpcodeMismatch {
            expected: CMD_GET_SLEDPARAM,
            actual: reply[0],
        });
    }
    let effect = SideLightEffect::from_id(reply[1]).unwrap_or(SideLightEffect::AlwaysOn);
    let speed = MAX_SPEED.saturating_sub(reply[2].min(MAX_SPEED));
    let brightness = reply[3];
    let option = reply[4] >> 4;
    let low = reply[4] & 0x0F;

    let mut u24 = Rgb::new(reply[5], reply[6], reply[7]).to_u24();
    if u24 == 16_449_530 {
        u24 = 0xFFFFFF;
    }
    let mut color = Rgb::from_u24(u24);
    if low != FLAG_DAZZLE
        && low != FLAG_NORMAL
        && let Some(preset) = common_preset_color(low)
    {
        color = preset;
    }
    let dazzle = if effect == SideLightEffect::MusicFollow2 {
        low == 0
    } else {
        low == FLAG_DAZZLE
    };

    Ok(SideLightSetting {
        effect,
        speed,
        brightness,
        option,
        dazzle,
        color,
    })
}

/// Encode `Opcode 0x0F` (`sendSyncColor`) real-time RAM RGB frame into 7 × 64-byte packets.
///
/// Streams 126 RGB slots (`378 bytes` + `14` zero pad bytes across 7 × 56-byte chunks) directly
/// into MCU SRAM with **zero Flash writes**.
/// Requires the keyboard to be in [`MainLightEffect::ScreenColor`] (`mode 21`).
pub fn encode_sync_color_packets(slots: &[Rgb; RGB_STREAM_SLOTS]) -> [[u8; 64]; 7] {
    let mut flat = [0u8; 7 * 56]; // 392 bytes
    for (idx, rgb) in slots.iter().enumerate() {
        let base = idx * 3;
        flat[base] = rgb.r;
        flat[base + 1] = rgb.g;
        flat[base + 2] = rgb.b;
    }

    let mut pkts = [[0u8; 64]; 7];
    for (page, pkt) in pkts.iter_mut().enumerate() {
        pkt[0] = CMD_SEND_SYNC_COLOR;
        pkt[1] = 1;
        pkt[2] = page as u8;
        pkt[3] = 56;
        pkt[4] = u8::from(page == 6);
        let start = page * 56;
        pkt[8..64].copy_from_slice(&flat[start..start + 56]);
    }
    pkts
}

/// Encode static per-key lighting layer `0..=4` (`Opcode 0x0C` `SET_USERPIC`) into 7 × 64-byte packets.
pub fn encode_user_pic_packets(layer: u8, slots: &[Rgb; RGB_STREAM_SLOTS]) -> [[u8; 64]; 7] {
    let mut flat = [0u8; 7 * 56];
    for (idx, rgb) in slots.iter().enumerate() {
        let base = idx * 3;
        flat[base] = rgb.r;
        flat[base + 1] = rgb.g;
        flat[base + 2] = rgb.b;
    }

    let mut pkts = [[0u8; 64]; 7];
    for (page, pkt) in pkts.iter_mut().enumerate() {
        pkt[0] = CMD_SET_USERPIC;
        pkt[1] = layer.min(4);
        pkt[2] = 0xFF;
        pkt[3] = page as u8;
        pkt[4] = if page == 6 { (378 - 56 * 6) as u8 } else { 56 };
        pkt[5] = u8::from(page == 6);
        let start = page * 56;
        pkt[8..64].copy_from_slice(&flat[start..start + 56]);
    }
    pkts
}

/// Encode a single animated per-key GIF frame (`Opcode 0x12` `SET_USERGIF`) into 7 × 64-byte packets.
pub fn encode_user_gif_frame(
    current_frame: u8,
    total_frames: u8,
    frame_delay_ms: u16,
    slots: &[Rgb; RGB_STREAM_SLOTS],
) -> [[u8; 64]; 7] {
    let mut flat = [0u8; 7 * 56];
    for (idx, rgb) in slots.iter().enumerate() {
        let base = idx * 3;
        flat[base] = rgb.r;
        flat[base + 1] = rgb.g;
        flat[base + 2] = rgb.b;
    }

    let mut pkts = [[0u8; 64]; 7];
    for (page, pkt) in pkts.iter_mut().enumerate() {
        pkt[0] = CMD_SET_USERGIF;
        pkt[1] = current_frame;
        pkt[2] = page as u8;
        pkt[3] = 1;
        pkt[4] = total_frames;
        pkt[5] = (frame_delay_ms & 0xFF) as u8;
        pkt[6] = ((frame_delay_ms >> 8) & 0xFF) as u8;
        let start = page * 56;
        pkt[8..64].copy_from_slice(&flat[start..start + 56]);
    }
    pkts
}
