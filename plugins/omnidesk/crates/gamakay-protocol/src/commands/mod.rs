//! High-level `GamakayDevice` controller uniting all `RY5088` (`TK75 HE V2 ISO`) subsystems.

mod device_ext;
pub mod ha_open;
pub mod keymap_macro;
pub mod lighting;
pub mod magnetism;
pub mod screen;

use std::thread;
use std::time::Duration;

use crate::commands::ha_open::{HaKeyEvent, HaZoneOverlay};
use crate::commands::keymap_macro::{
    CMD_GET_AUTOOSEN, CMD_GET_DEBOUNCE, CMD_GET_FN, CMD_GET_KBOPTION, CMD_GET_KEYMATRIX,
    CMD_GET_MACRO, CMD_GET_PROFILE, CMD_GET_REPORT_RATE, CMD_GET_SLEEPTIME, CMD_SET_AUTOOSEN,
    CMD_SET_DEBOUNCE, CMD_SET_KBOPTION, CMD_SET_MACRO, CMD_SET_PROFILE, CMD_SET_REPORT_RATE,
    CMD_SET_SLEEPTIME, KeyAssignment, KeyboardOptions, MacroDefinition, OsMode, PollingRate,
    SleepTimers, encode_set_single_fn_key, encode_set_single_key,
};
use crate::commands::lighting::{
    CMD_GET_LEDONOFF, CMD_GET_LEDPARAM, CMD_GET_SLEDPARAM, LightSetting, MainLightEffect, Rgb,
    SideLightSetting, decode_get_light_setting, decode_get_side_light_setting,
    encode_set_light_setting, encode_set_side_light_setting, encode_sync_color_packets,
    encode_user_gif_frame, encode_user_pic_packets,
};
use crate::commands::magnetism::{
    CMD_SET_MAGNETISM_CAL_MAX, CMD_SET_MAGNETISM_CAL_ZERO, CMD_SET_MAGNETISM_REPORT,
    KeyMagnetismConfig, KeyMagnetismMode, LiveKeySample, SwitchType, decode_u8_slot_pages,
    decode_u16_slot_pages, encode_get_magnetism_page, encode_single_key_magnetism_update,
    encode_snap_tap_pair, subcmd, supports_top_deadzone, travel_multiplier,
};
use crate::commands::screen::{
    CMD_GET_MLED_VERSION, CMD_GET_OLED_VERSION, CMD_SET_OLEDLANGUAGE, RtcTimestamp,
    ScreenSystemInfo, encode_tft_data_chunks, encode_tft_upload_handshake,
};
use crate::layout_tk75_iso::{MATRIX_SLOTS, RGB_STREAM_SLOTS, physical_led_keys};
use crate::transport::{
    ChecksumKind, ConnectionMode, DeviceIdentity, HidChannel, HidTransport, ProtocolError, Result,
    model_name_for_dev_id,
};

pub const CMD_GET_RF_VERSION: u8 = 0x80;
pub const CMD_GET_USB_VERSION: u8 = 0x8F;

const VENDOR_WRITE_SETTLE_MS: u64 = 100;

/// High-level driver handle for a GamaKay TK75 HE V2 (or compatible RY5088) keyboard.
pub struct GamakayDevice<T: HidChannel = HidTransport> {
    channel: T,
    cached_usb_ver: u16,
    cached_rf_ver: Option<u16>,
}

impl GamakayDevice<HidTransport> {
    /// Discover and open any connected GamaKay / Akko RY5088 keyboard over USB or 2.4 GHz receiver.
    pub fn open() -> Result<Self> {
        let transport = HidTransport::open_any()?;
        Self::from_channel(transport)
    }

    /// Discover and open ALL connected GamaKay / Akko RY5088 keyboards over USB or 2.4 GHz receivers.
    pub fn open_all() -> Result<Vec<Self>> {
        let transports = HidTransport::open_all()?;
        transports.into_iter().map(Self::from_channel).collect()
    }
}

impl<T: HidChannel> GamakayDevice<T> {
    pub fn from_channel(channel: T) -> Result<Self> {
        Ok(Self {
            channel,
            cached_usb_ver: 0x0506,
            cached_rf_ver: None,
        })
    }

    pub fn channel_mut(&mut self) -> &mut T {
        &mut self.channel
    }

    /// Read full hardware & firmware identity (`0x8F`, `0x80`, `0xAE`, `0xAD`, plus battery).
    pub fn read_identity(&mut self) -> Result<DeviceIdentity> {
        let usb_reply =
            self.channel
                .query_cmd(&[CMD_GET_USB_VERSION], ChecksumKind::Bit7, 10, 15)?;
        let dev_id = u32::from_le_bytes([usb_reply[1], usb_reply[2], usb_reply[3], usb_reply[4]]);
        let usb_version = u16::from_le_bytes([usb_reply[7], usb_reply[8]]);
        let supports_light_sync =
            self.channel.connection_mode() == ConnectionMode::Usb && usb_reply[11] == 1;

        let rf_version = self
            .channel
            .query_cmd(&[CMD_GET_RF_VERSION], ChecksumKind::Bit7, 10, 15)
            .ok()
            .and_then(|r| {
                let v = u16::from_le_bytes([r[1], r[2]]);
                (v != 0).then_some(v)
            });

        let mled_version = self
            .channel
            .query_cmd(&[CMD_GET_MLED_VERSION], ChecksumKind::Bit7, 10, 15)
            .ok()
            .and_then(|r| {
                let v = u16::from_le_bytes([r[1], r[2]]);
                (v != 0).then_some(v)
            });

        let (oled_version, flash_version) = self
            .channel
            .query_cmd(&[CMD_GET_OLED_VERSION], ChecksumKind::Bit7, 10, 15)
            .ok()
            .map(|r| {
                let ov = u16::from_le_bytes([r[1], r[2]]);
                let fv = u16::from_le_bytes([r[3], r[4]]);
                ((ov != 0).then_some(ov), (fv != 0).then_some(fv))
            })
            .unwrap_or((None, None));

        self.cached_usb_ver = usb_version;
        self.cached_rf_ver = rf_version;

        let (battery_pct, is_online) = self.channel.read_battery_status()?;
        let (vid, pid, product_string, interface_path) = self.channel.transport_metadata();

        Ok(DeviceIdentity {
            vid,
            pid,
            dev_id,
            model_name: model_name_for_dev_id(dev_id).to_owned(),
            usb_version,
            rf_version,
            mled_version,
            oled_version,
            flash_version,
            supports_light_sync,
            connection_mode: self.channel.connection_mode(),
            battery_pct,
            is_online,
            product_string,
            interface_path,
        })
    }

    // -------------------------------------------------------------------------
    // Profiles, Polling Rate, Debounce, Options & Sleep Timers
    // -------------------------------------------------------------------------

    pub fn get_profile(&mut self) -> Result<u8> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_PROFILE], ChecksumKind::Bit7, 10, 10)?;
        Ok(r[1])
    }

    pub fn set_profile(&mut self, profile: u8) -> Result<()> {
        if profile > 3 {
            return Err(ProtocolError::InvalidParameter(
                "Profile index must be 0..=3".into(),
            ));
        }
        self.channel.send_cmd(
            &[CMD_SET_PROFILE, profile],
            ChecksumKind::Bit7,
            VENDOR_WRITE_SETTLE_MS,
        )
    }

    pub fn get_polling_rate(&mut self) -> Result<PollingRate> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_REPORT_RATE], ChecksumKind::Bit7, 10, 10)?;
        PollingRate::from_wire(r[2]).ok_or_else(|| {
            ProtocolError::DeviceRefused(format!("Unknown polling rate byte {}", r[2]))
        })
    }

    pub fn set_polling_rate(&mut self, rate: PollingRate) -> Result<()> {
        self.channel.send_cmd(
            &[CMD_SET_REPORT_RATE, 0, rate.to_wire()],
            ChecksumKind::Bit7,
            VENDOR_WRITE_SETTLE_MS,
        )
    }

    pub fn get_debounce_ms(&mut self) -> Result<u8> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_DEBOUNCE], ChecksumKind::Bit7, 10, 10)?;
        Ok(r[1])
    }

    pub fn set_debounce_ms(&mut self, ms: u8) -> Result<()> {
        self.channel.send_cmd(
            &[CMD_SET_DEBOUNCE, ms],
            ChecksumKind::Bit7,
            VENDOR_WRITE_SETTLE_MS,
        )
    }

    pub fn get_keyboard_options(&mut self) -> Result<KeyboardOptions> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_KBOPTION], ChecksumKind::Bit7, 10, 10)?;
        Ok(KeyboardOptions {
            os_mode: OsMode::from_wire(r[1]),
            fn_layer: r[2],
            anti_mistouch: r[3] != 0,
            rt_stability_ms: if r[4] > 5 { 0 } else { r[4] * 25 },
            wasd_arrow_swap: r[5] == 1,
        })
    }

    pub fn set_keyboard_options(&mut self, opts: KeyboardOptions) -> Result<()> {
        let pkt = [
            CMD_SET_KBOPTION,
            opts.os_mode as u8,
            opts.fn_layer,
            u8::from(opts.anti_mistouch),
            (opts.rt_stability_ms / 25).min(5),
            u8::from(opts.wasd_arrow_swap),
        ];
        self.channel
            .send_cmd(&pkt, ChecksumKind::Bit7, VENDOR_WRITE_SETTLE_MS)
    }

    pub fn get_sleep_timers(&mut self) -> Result<SleepTimers> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_SLEEPTIME], ChecksumKind::Bit7, 10, 10)?;
        Ok(SleepTimers {
            bt_idle_sec: u16::from_le_bytes([r[8], r[9]]),
            dongle_24g_idle_sec: u16::from_le_bytes([r[10], r[11]]),
            bt_deep_sec: u16::from_le_bytes([r[12], r[13]]),
            dongle_24g_deep_sec: u16::from_le_bytes([r[14], r[15]]),
        })
    }

    pub fn set_sleep_timers(&mut self, timers: SleepTimers) -> Result<()> {
        let mut pkt = [0u8; 64];
        pkt[0] = CMD_SET_SLEEPTIME;
        pkt[8..10].copy_from_slice(&timers.bt_idle_sec.to_le_bytes());
        pkt[10..12].copy_from_slice(&timers.dongle_24g_idle_sec.to_le_bytes());
        pkt[12..14].copy_from_slice(&timers.bt_deep_sec.to_le_bytes());
        pkt[14..16].copy_from_slice(&timers.dongle_24g_deep_sec.to_le_bytes());
        self.channel
            .send_cmd(&pkt, ChecksumKind::Bit7, VENDOR_WRITE_SETTLE_MS)
    }

    pub fn get_auto_os_detection(&mut self) -> Result<bool> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_AUTOOSEN], ChecksumKind::Bit7, 10, 10)?;
        Ok(r[1] == 1)
    }

    pub fn set_auto_os_detection(&mut self, enabled: bool) -> Result<()> {
        self.channel.send_cmd(
            &[CMD_SET_AUTOOSEN, u8::from(enabled)],
            ChecksumKind::Bit7,
            VENDOR_WRITE_SETTLE_MS,
        )
    }

    // -------------------------------------------------------------------------
    // Lighting & 60 Hz Zero-Flash-Wear RAM RGB Sync (Opcode 0x0F)
    // -------------------------------------------------------------------------

    pub fn get_led_power_save(&mut self) -> Result<bool> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_LEDONOFF], ChecksumKind::Bit7, 10, 10)?;
        Ok(r[1] == 1)
    }

    pub fn get_light_setting(&mut self) -> Result<LightSetting> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_LEDPARAM], ChecksumKind::Bit7, 10, 10)?;
        decode_get_light_setting(&r)
    }

    pub fn set_light_setting(&mut self, cfg: &LightSetting) -> Result<()> {
        let (pkt, csum) = encode_set_light_setting(cfg);
        self.channel.send_cmd(&pkt, csum, VENDOR_WRITE_SETTLE_MS)
    }

    pub fn get_side_light_setting(&mut self) -> Result<SideLightSetting> {
        let r = self
            .channel
            .query_cmd(&[CMD_GET_SLEDPARAM], ChecksumKind::Bit7, 10, 10)?;
        decode_get_side_light_setting(&r)
    }

    pub fn set_side_light_setting(&mut self, cfg: &SideLightSetting) -> Result<()> {
        let (pkt, csum) = encode_set_side_light_setting(cfg);
        self.channel.send_cmd(&pkt, csum, VENDOR_WRITE_SETTLE_MS)
    }

    /// Switch the keyboard into `MainLightEffect::ScreenColor` (`mode 21`) if not already active,
    /// enabling real-time 60 Hz RAM RGB streaming via [`Self::stream_ram_rgb`].
    pub fn enter_ram_rgb_sync_mode(&mut self, brightness: u8) -> Result<()> {
        let current = self.get_light_setting().ok();
        if let Some(c) = current
            && c.effect == MainLightEffect::ScreenColor
            && c.brightness == brightness.min(4)
        {
            return Ok(());
        }
        let cfg = LightSetting {
            effect: MainLightEffect::ScreenColor,
            speed: 4,
            brightness: brightness.min(4),
            option: 0,
            dazzle: false,
            color: Rgb::BLACK,
        };
        self.set_light_setting(&cfg)
    }

    /// Stream a full 126-slot per-key RGB frame directly to MCU SRAM (`Opcode 0x0F`, **zero Flash wear**).
    pub fn stream_ram_rgb(&mut self, slots: &[Rgb; RGB_STREAM_SLOTS]) -> Result<()> {
        let pkts = encode_sync_color_packets(slots);
        for pkt in &pkts {
            self.channel.send_cmd(pkt, ChecksumKind::Bit7, 0)?;
        }
        Ok(())
    }

    /// Save a static custom per-key RGB layer (`0..=4`) to keyboard Flash (`Opcode 0x0C`).
    pub fn save_user_pic_layer(
        &mut self,
        layer: u8,
        slots: &[Rgb; RGB_STREAM_SLOTS],
    ) -> Result<()> {
        let pkts = encode_user_pic_packets(layer, slots);
        for pkt in &pkts {
            self.channel.send_cmd(pkt, ChecksumKind::Bit7, 10)?;
        }
        thread::sleep(Duration::from_millis(VENDOR_WRITE_SETTLE_MS));
        Ok(())
    }

    /// Upload a per-key animated GIF frame (`Opcode 0x12`).
    pub fn upload_user_gif_frame(
        &mut self,
        current_frame: u8,
        total_frames: u8,
        frame_delay_ms: u16,
        slots: &[Rgb; RGB_STREAM_SLOTS],
    ) -> Result<()> {
        let pkts = encode_user_gif_frame(current_frame, total_frames, frame_delay_ms, slots);
        for pkt in &pkts {
            self.channel.send_cmd(pkt, ChecksumKind::Bit7, 5)?;
        }
        Ok(())
    }
}
