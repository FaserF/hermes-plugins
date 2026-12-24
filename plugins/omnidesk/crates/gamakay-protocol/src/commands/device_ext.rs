//! Keymatrix, Fn layer, macro, Hall-Effect magnetism, TFT LCD, and HA sub-protocol methods for `GamakayDevice`.

use super::*;

impl<T: HidChannel> GamakayDevice<T> {
    // -------------------------------------------------------------------------
    // Keymatrix, Fn Layer & Hardware Macros
    // -------------------------------------------------------------------------

    /// Read the complete 512-byte (`128 × 4-byte`) keymap matrix for `profile` (`0..=3`).
    pub fn get_key_matrix(&mut self, profile: u8, sub_layer: u8) -> Result<[u8; 512]> {
        let mut out = [0u8; 512];
        for page in 0..8u8 {
            let req = [CMD_GET_KEYMATRIX, profile.min(3), 0xFF, page, sub_layer];
            let r = self
                .channel
                .query_raw_page(&req, ChecksumKind::Bit7, 10, 10)?;
            let start = usize::from(page) * 64;
            out[start..start + 64].copy_from_slice(&r);
        }
        Ok(out)
    }

    pub fn set_single_key(
        &mut self,
        profile: u8,
        matrix_slot: u8,
        assignment: KeyAssignment,
    ) -> Result<()> {
        let pkt = encode_set_single_key(profile, matrix_slot, true, 0, assignment)?;
        self.channel
            .send_cmd(&pkt, ChecksumKind::Bit7, VENDOR_WRITE_SETTLE_MS)
    }

    pub fn get_fn_matrix(&mut self, os_mode: OsMode, fn_layer: u8) -> Result<[u8; 512]> {
        let mut out = [0u8; 512];
        for page in 0..8u8 {
            let req = [CMD_GET_FN, os_mode as u8, fn_layer, 0xFF, page];
            let r = self
                .channel
                .query_raw_page(&req, ChecksumKind::Bit7, 10, 10)?;
            let start = usize::from(page) * 64;
            out[start..start + 64].copy_from_slice(&r);
        }
        Ok(out)
    }

    pub fn set_single_fn_key(
        &mut self,
        os_mode: OsMode,
        fn_layer: u8,
        matrix_slot: u8,
        assignment: KeyAssignment,
    ) -> Result<()> {
        let pkt = encode_set_single_fn_key(os_mode, fn_layer, matrix_slot, assignment)?;
        self.channel
            .send_cmd(&pkt, ChecksumKind::Bit7, VENDOR_WRITE_SETTLE_MS)
    }

    pub fn get_macro(&mut self, macro_index: u8) -> Result<MacroDefinition> {
        let mut raw = Vec::with_capacity(256);
        for page in 0..4u8 {
            let req = [CMD_GET_MACRO, macro_index, page];
            let r = self
                .channel
                .query_raw_page(&req, ChecksumKind::Bit7, 10, 10)?;
            raw.extend_from_slice(&r);
            if r.windows(4).any(|w| w == [0, 0, 0, 0]) {
                break;
            }
        }
        Ok(MacroDefinition::from_bytes(&raw))
    }

    pub fn set_macro(&mut self, macro_index: u8, def: &MacroDefinition) -> Result<()> {
        let buf = def.to_bytes()?;
        let active_pages = (0..5usize)
            .filter(|&p| {
                let s = p * 56;
                let e = (s + 56).min(buf.len());
                buf[s..e].iter().any(|&b| b != 0)
            })
            .count()
            .max(1);

        for page in 0..active_pages {
            let mut pkt = [0u8; 64];
            pkt[0] = CMD_SET_MACRO;
            pkt[1] = macro_index;
            pkt[2] = page as u8;
            pkt[3] = 56;
            pkt[4] = u8::from(page + 1 == active_pages);
            let s = page * 56;
            let e = (s + 56).min(buf.len());
            pkt[8..8 + (e - s)].copy_from_slice(&buf[s..e]);
            self.channel.send_cmd(&pkt, ChecksumKind::Bit7, 10)?;
        }
        thread::sleep(Duration::from_millis(VENDOR_WRITE_SETTLE_MS));
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Hall-Effect Magnetism Engine (Actuation, RT, DKS, MT, Snap-Tap, Live Travel)
    // -------------------------------------------------------------------------

    fn read_mag_u16(&mut self, sub_op: u8, fast: bool) -> Result<[u16; MATRIX_SLOTS]> {
        let delay = if fast { 1 } else { 10 };
        let mut pages = [[0u8; 64]; 4];
        for (i, page_buf) in pages.iter_mut().enumerate() {
            let req = encode_get_magnetism_page(sub_op, i as u8);
            *page_buf = self
                .channel
                .query_raw_page(&req, ChecksumKind::Bit7, delay, delay)?;
        }
        Ok(decode_u16_slot_pages(&pages))
    }

    fn read_mag_u8(&mut self, sub_op: u8) -> Result<[u8; MATRIX_SLOTS]> {
        let mut pages = [[0u8; 64]; 2];
        for (i, page_buf) in pages.iter_mut().enumerate() {
            let req = encode_get_magnetism_page(sub_op, i as u8);
            *page_buf = self
                .channel
                .query_raw_page(&req, ChecksumKind::Bit7, 10, 10)?;
        }
        Ok(decode_u8_slot_pages(&pages))
    }

    /// Read full Hall-Effect configuration for all 82 physical keys on the TK75 HE V2.
    pub fn get_all_magnetism_configs(&mut self) -> Result<Vec<KeyMagnetismConfig>> {
        let mult = f32::from(travel_multiplier(self.cached_usb_ver, self.cached_rf_ver));
        let has_top_dz = supports_top_deadzone(self.cached_usb_ver, self.cached_rf_ver);

        let modes_raw = self.read_mag_u8(subcmd::KEY_MODE)?;
        let press_raw = self.read_mag_u16(subcmd::PRESS_TRAVEL, false)?;
        let lift_raw = self.read_mag_u16(subcmd::LIFT_TRAVEL, false)?;
        let deadzone_raw = self.read_mag_u16(subcmd::BOTTOM_DEADZONE, false)?;

        let any_rt = modes_raw.iter().any(|&b| (b & 0x80) != 0);
        let rt_press_raw = if any_rt {
            self.read_mag_u16(subcmd::RT_PRESS_TRAVEL, false)?
        } else {
            [0u16; MATRIX_SLOTS]
        };
        let rt_lift_raw = if any_rt {
            self.read_mag_u16(subcmd::RT_LIFT_TRAVEL, false)?
        } else {
            [0u16; MATRIX_SLOTS]
        };

        let any_snap = modes_raw.iter().any(|&b| (b & 0x7F) == 7);
        let snap_raw = if any_snap {
            self.read_mag_u8(subcmd::SNAP_TAP_PARTNER)?
        } else {
            [0u8; MATRIX_SLOTS]
        };

        let top_dz_raw = if has_top_dz {
            self.read_mag_u8(subcmd::TOP_DEADZONE)
                .unwrap_or([0u8; MATRIX_SLOTS])
        } else {
            [0u8; MATRIX_SLOTS]
        };

        let switch_raw = self
            .read_mag_u8(subcmd::SWITCH_TYPE)
            .unwrap_or([0u8; MATRIX_SLOTS]);

        let mut out = Vec::with_capacity(82);
        for key in physical_led_keys() {
            let s = usize::from(key.matrix_slot);
            let (mode, rapid_trigger) = KeyMagnetismMode::from_byte(modes_raw[s]);
            out.push(KeyMagnetismConfig {
                matrix_slot: key.matrix_slot,
                key_id: key.id.to_owned(),
                mode,
                rapid_trigger,
                actuation_mm: f32::from(press_raw[s]) / mult,
                release_mm: f32::from(lift_raw[s]) / mult,
                rt_press_mm: f32::from(rt_press_raw[s]) / mult,
                rt_lift_mm: f32::from(rt_lift_raw[s]) / mult,
                bottom_deadzone_mm: f32::from(deadzone_raw[s]) / mult,
                top_deadzone_mm: f32::from(top_dz_raw[s]) / mult,
                dks_travel_mm: 1.5,
                dks_triggers: [0; 4],
                mt_time_ms: 200,
                snap_partner_slot: (mode == KeyMagnetismMode::SnapTap).then_some(snap_raw[s]),
                switch_type: SwitchType::from_id(switch_raw[s]),
            });
        }
        Ok(out)
    }

    /// Update actuation, Rapid Trigger, deadzone, and mode for a single key (`Opcode 0x65`).
    pub fn set_single_key_magnetism(&mut self, cfg: &KeyMagnetismConfig) -> Result<()> {
        let mult = travel_multiplier(self.cached_usb_ver, self.cached_rf_ver);
        let has_top_dz = supports_top_deadzone(self.cached_usb_ver, self.cached_rf_ver);
        let pkts = encode_single_key_magnetism_update(cfg, mult, has_top_dz)?;
        for pkt in &pkts {
            self.channel.send_cmd(pkt, ChecksumKind::Bit7, 10)?;
        }
        thread::sleep(Duration::from_millis(VENDOR_WRITE_SETTLE_MS));
        Ok(())
    }

    /// Configure a `Snap-Tap (SOCD)` opposed key pair (e.g. `KeyA` + `KeyD`).
    pub fn set_snap_tap_pair(&mut self, slot_a: u8, slot_b: u8, rapid_trigger: bool) -> Result<()> {
        let pkts = encode_snap_tap_pair(slot_a, slot_b, rapid_trigger, rapid_trigger)?;
        for pkt in &pkts {
            self.channel.send_cmd(pkt, ChecksumKind::Bit7, 10)?;
        }
        thread::sleep(Duration::from_millis(VENDOR_WRITE_SETTLE_MS));
        Ok(())
    }

    /// Enable or disable live analog travel sensor streaming (`Opcode 0x1B`).
    pub fn set_live_travel_reporting(&mut self, enabled: bool) -> Result<()> {
        self.channel.send_cmd(
            &[CMD_SET_MAGNETISM_REPORT, u8::from(enabled)],
            ChecksumKind::Bit7,
            VENDOR_WRITE_SETTLE_MS,
        )
    }

    /// Poll real-time pressed travel (in `mm`) across all 82 Hall-Effect keys (`subcmd 254`).
    pub fn read_live_travel_samples(&mut self) -> Result<Vec<LiveKeySample>> {
        let mult = f32::from(travel_multiplier(self.cached_usb_ver, self.cached_rf_ver));
        let travels = self.read_mag_u16(subcmd::LIVE_TRAVEL, true)?;
        let mut samples = Vec::with_capacity(82);
        for key in physical_led_keys() {
            let s = usize::from(key.matrix_slot);
            samples.push(LiveKeySample {
                matrix_slot: key.matrix_slot,
                key_id: key.id,
                label: key.label,
                travel_mm: f32::from(travels[s]) / mult,
                raw_flux: travels[s],
            });
        }
        Ok(samples)
    }

    pub fn set_zero_calibration(&mut self, active: bool) -> Result<()> {
        self.channel.send_cmd(
            &[CMD_SET_MAGNETISM_CAL_ZERO, u8::from(active)],
            ChecksumKind::Bit7,
            VENDOR_WRITE_SETTLE_MS,
        )
    }

    pub fn set_max_calibration(&mut self, active: bool) -> Result<()> {
        self.channel.send_cmd(
            &[CMD_SET_MAGNETISM_CAL_MAX, u8::from(active)],
            ChecksumKind::Bit7,
            VENDOR_WRITE_SETTLE_MS,
        )
    }

    // -------------------------------------------------------------------------
    // 128×128 TFT LCD Screen (Clock 0x28, SysInfo 0x22, RGB565 Upload 0xA5/0x25)
    // -------------------------------------------------------------------------

    /// Sync RTC date/time to the TFT screen (`Opcode 0x28`, zero-wait RAM command).
    pub fn sync_screen_clock(&mut self, ts: RtcTimestamp) -> Result<()> {
        let pkt = ts.encode_packet();
        self.channel.send_cmd(&pkt, ChecksumKind::Bit7, 10)
    }

    /// Push live host / Home Assistant telemetry to the TFT screen (`Opcode 0x22`, RAM command).
    pub fn push_screen_system_info(&mut self, info: ScreenSystemInfo) -> Result<()> {
        let pkt = info.encode_packet();
        self.channel.send_cmd(&pkt, ChecksumKind::Bit7, 10)
    }

    pub fn set_screen_language_english(&mut self, english: bool) -> Result<()> {
        self.channel.send_cmd(
            &[CMD_SET_OLEDLANGUAGE, u8::from(english)],
            ChecksumKind::Bit7,
            VENDOR_WRITE_SETTLE_MS,
        )
    }

    /// Upload a `128×128` `RGB565` image frame to SPI Flash slot `0..=4` (`0xA5` + `0x25`).
    pub fn upload_tft_rgb565_frame(
        &mut self,
        slot: u8,
        current_frame: u8,
        total_frames: u8,
        frame_delay_ticks: u8,
        rgb565_data: &[u8],
    ) -> Result<()> {
        let handshake = encode_tft_upload_handshake(
            slot,
            current_frame,
            total_frames,
            frame_delay_ticks,
            rgb565_data.len(),
        );
        let mut ready = false;
        for _ in 0..10 {
            if let Ok(r) = self
                .channel
                .query_cmd(&handshake, ChecksumKind::Bit7, 10, 100)
                && r[1] == 1
            {
                ready = true;
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        if !ready {
            return Err(ProtocolError::DeviceRefused(
                "TFT LCD controller did not acknowledge 0xA5 upload handshake".into(),
            ));
        }
        thread::sleep(Duration::from_millis(10));

        let chunks =
            encode_tft_data_chunks(current_frame, total_frames, frame_delay_ticks, rgb565_data);
        for pkt in &chunks {
            self.channel.send_cmd(pkt, ChecksumKind::Bit7, 2)?;
        }
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Open Home Assistant HID Sub-Protocol (0xB0..0xB4)
    // -------------------------------------------------------------------------

    pub fn send_ha_zone_overlay(&mut self, overlay: &HaZoneOverlay) -> Result<()> {
        let pkt = overlay.encode_packet();
        self.channel.send_cmd(&pkt, ChecksumKind::Bit7, 0)
    }

    pub fn poll_ha_key_event(&mut self) -> Result<Option<HaKeyEvent>> {
        let Some(raw) = self.channel.poll_event()? else {
            return Ok(None);
        };
        Ok(HaKeyEvent::decode_packet(&raw))
    }
}
