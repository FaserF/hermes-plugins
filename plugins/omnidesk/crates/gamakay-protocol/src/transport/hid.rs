//! Live `hidapi` hardware transport supporting direct USB (`0x3151:0x5030`) and 2.4 GHz dongles.

use super::*;

/// Live `hidapi` hardware transport supporting direct USB (`0x3151:0x5030`) and 2.4 GHz dongles.
pub struct HidTransport {
    config_dev: HidDevice,
    event_dev: Option<HidDevice>,
    mode: ConnectionMode,
    vid: u16,
    pid: u16,
    product_string: Option<String>,
    interface_path: String,
    dongle_selected_kb: bool,
}

impl HidTransport {
    /// Discover and open the first connected GamaKay RY5088 keyboard (preferring direct USB over 2.4 GHz).
    pub fn open_any() -> Result<Self> {
        let api = HidApi::new()?;

        // 1. Prefer direct USB connection on Usage Page 0xFFFF, Usage 0x0002 (MI_02)
        let mut usb_candidates: Vec<&DeviceInfo> = api
            .device_list()
            .filter(|d| {
                d.vendor_id() == GAMAKAY_VID
                    && KEYBOARD_PIDS.contains(&d.product_id())
                    && d.usage_page() == VENDOR_USAGE_PAGE
                    && d.usage() == CONFIG_USAGE
            })
            .collect();

        // Sort so TK75_HE_V2_PID (0x5030) comes first
        usb_candidates.sort_by_key(|d| {
            if d.product_id() == TK75_HE_V2_PID {
                0
            } else {
                1
            }
        });

        if let Some(info) = usb_candidates.first() {
            return Self::open_from_info(&api, info, ConnectionMode::Usb);
        }

        // 2. Fallback: Check 2.4 GHz wireless receivers
        for info in api.device_list() {
            if DONGLE_VID_PIDS.contains(&(info.vendor_id(), info.product_id()))
                && info.usage_page() == VENDOR_USAGE_PAGE
                && info.usage() == CONFIG_USAGE
                && let Ok(mut transport) =
                    Self::open_from_info(&api, info, ConnectionMode::Dongle24G)
                && let Ok(status) = transport.query_dongle_f7()
                && status.is_online
            {
                return Ok(transport);
            }
        }

        Err(ProtocolError::DeviceNotFound)
    }

    /// Discover and open ALL connected RongYuan/Akko (`0x3151`) keyboards (both direct USB and online 2.4 GHz dongles).
    pub fn open_all() -> Result<Vec<Self>> {
        let api = HidApi::new()?;
        let mut out = Vec::new();
        let mut seen_paths = std::collections::HashSet::new();

        // 1. Direct USB keyboards on Usage Page 0xFFFF, Usage 0x0002
        for info in api.device_list() {
            if info.vendor_id() == GAMAKAY_VID
                && KEYBOARD_PIDS.contains(&info.product_id())
                && info.usage_page() == VENDOR_USAGE_PAGE
                && info.usage() == CONFIG_USAGE
            {
                let path = info.path().to_string_lossy().into_owned();
                if seen_paths.insert(path)
                    && let Ok(transport) = Self::open_from_info(&api, info, ConnectionMode::Usb)
                {
                    out.push(transport);
                }
            }
        }

        // 2. 2.4 GHz wireless receivers
        for info in api.device_list() {
            if DONGLE_VID_PIDS.contains(&(info.vendor_id(), info.product_id()))
                && info.usage_page() == VENDOR_USAGE_PAGE
                && info.usage() == CONFIG_USAGE
            {
                let path = info.path().to_string_lossy().into_owned();
                if seen_paths.insert(path)
                    && let Ok(mut transport) =
                        Self::open_from_info(&api, info, ConnectionMode::Dongle24G)
                {
                    let f7_online = transport
                        .query_dongle_f7()
                        .map(|s| s.is_online)
                        .unwrap_or(false);
                    // Some Akko 2.4G receivers respond directly to 0x8F even when 0xF7 differs
                    if f7_online
                        || transport
                            .query_cmd(&[0x8F], ChecksumKind::Bit7, 10, 15)
                            .is_ok()
                    {
                        out.push(transport);
                    }
                }
            }
        }

        Ok(out)
    }

    /// Read-only enumeration of all connected `0x3151` (GamaKay/Akko) and `0x2516` (Cooler Master) HID interfaces.
    pub fn enumerate_hid_interfaces() -> Result<Vec<HidInterfaceSummary>> {
        let api = HidApi::new()?;
        let mut out = Vec::new();
        for info in api.device_list() {
            let vid = info.vendor_id();
            if vid == GAMAKAY_VID || vid == 0x347A || vid == 0x374A || vid == 0x2516 {
                out.push(HidInterfaceSummary {
                    vid,
                    pid: info.product_id(),
                    release_number: info.release_number(),
                    usage_page: info.usage_page(),
                    usage: info.usage(),
                    interface_number: info.interface_number(),
                    manufacturer: info.manufacturer_string().map(ToOwned::to_owned),
                    product: info.product_string().map(ToOwned::to_owned),
                    path: info.path().to_string_lossy().into_owned(),
                });
            }
        }
        Ok(out)
    }

    fn open_from_info(api: &HidApi, info: &DeviceInfo, mode: ConnectionMode) -> Result<Self> {
        let config_dev = info.open_device(api)?;
        let vid = info.vendor_id();
        let pid = info.product_id();
        let product_string = info.product_string().map(ToOwned::to_owned);
        let interface_path = info.path().to_string_lossy().into_owned();

        // Also try opening companion asynchronous event interface MI_01 (0xFFFF:0x0001) non-blocking
        let event_dev = api
            .device_list()
            .find(|d| {
                d.vendor_id() == vid
                    && d.product_id() == pid
                    && d.usage_page() == VENDOR_USAGE_PAGE
                    && d.usage() == EVENT_USAGE
            })
            .and_then(|d| d.open_device(api).ok());

        if let Some(ref ev) = event_dev {
            let _ = ev.set_blocking_mode(false);
        }

        debug!(
            vid = format!("0x{vid:04X}"),
            pid = format!("0x{pid:04X}"),
            ?mode,
            path = %interface_path,
            has_event_iface = event_dev.is_some(),
            "Opened GamaKay HID transport"
        );

        Ok(Self {
            config_dev,
            event_dev,
            mode,
            vid,
            pid,
            product_string,
            interface_path,
            dongle_selected_kb: false,
        })
    }

    fn raw_send_feature(&self, pkt64: &[u8; 64]) -> Result<()> {
        let mut report = [0u8; 65];
        report[0] = 0x00; // Report ID 0
        report[1..65].copy_from_slice(pkt64);
        trace!(
            opcode = format!("0x{:02X}", pkt64[0]),
            "HID send_feature_report"
        );
        self.config_dev.send_feature_report(&report)?;
        Ok(())
    }

    fn raw_get_feature(&self) -> Result<[u8; 64]> {
        let mut report = [0u8; 65];
        report[0] = 0x00; // Report ID 0
        let n = self.config_dev.get_feature_report(&mut report)?;
        let mut out = [0u8; 64];
        if n >= 65 {
            out.copy_from_slice(&report[1..65]);
        } else if n > 1 {
            let copy_len = (n - 1).min(64);
            out[..copy_len].copy_from_slice(&report[1..=copy_len]);
        }
        trace!(
            opcode = format!("0x{:02X}", out[0]),
            len = n,
            "HID get_feature_report"
        );
        Ok(out)
    }

    /// Query 2.4 GHz receiver status via `Opcode 0xF7` (`___dongleCheck24GStatusByF7`).
    pub fn query_dongle_f7(&mut self) -> Result<DongleKeyboardStatus> {
        let mut req = [0u8; 64];
        req[0] = 0xF7;
        thread::sleep(Duration::from_millis(10));
        self.raw_send_feature(&req)?;
        thread::sleep(Duration::from_millis(10));
        let r = self.raw_get_feature()?;
        let paired_mask = r[6];
        let kb_paired = paired_mask == 1 || paired_mask == 3;
        Ok(DongleKeyboardStatus {
            is_can_read: kb_paired && r[0] == 1,
            battery_pct: if kb_paired { r[1].min(100) } else { 0 },
            is_online: kb_paired && r[3] == 0,
            is_can_send: kb_paired && r[5] == 1,
            is_rf_boot: kb_paired && r[8] == 1,
        })
    }

    fn ensure_dongle_can_send(&mut self) -> Result<()> {
        for _ in 0..5 {
            thread::sleep(Duration::from_millis(40));
            let st = self.query_dongle_f7()?;
            if !st.is_online {
                return Err(ProtocolError::WirelessOffline);
            }
            if st.is_can_send {
                if !self.dongle_selected_kb {
                    let mut f6 = [0u8; 64];
                    f6[0] = 0xF6;
                    f6[1] = 0x0A; // 10 = keyboard target
                    thread::sleep(Duration::from_millis(10));
                    self.raw_send_feature(&f6)?;
                    self.dongle_selected_kb = true;
                }
                thread::sleep(Duration::from_millis(10));
                return Ok(());
            }
        }
        Err(ProtocolError::DeviceRefused(
            "2.4 GHz dongle busy (isCanSend=false)".into(),
        ))
    }

    fn ensure_dongle_can_read(&mut self) -> Result<()> {
        for _ in 0..5 {
            thread::sleep(Duration::from_millis(40));
            let st = self.query_dongle_f7()?;
            if st.is_can_read {
                let mut fc = [0u8; 64];
                fc[0] = 0xFC;
                thread::sleep(Duration::from_millis(10));
                self.raw_send_feature(&fc)?;
                thread::sleep(Duration::from_millis(10));
                return Ok(());
            }
        }
        Err(ProtocolError::DeviceRefused(
            "2.4 GHz dongle read timeout (isCanRead=false)".into(),
        ))
    }
}

impl HidChannel for HidTransport {
    fn connection_mode(&self) -> ConnectionMode {
        self.mode
    }

    fn send_cmd(&mut self, pkt: &[u8], checksum: ChecksumKind, post_delay_ms: u64) -> Result<()> {
        let mut buf = [0u8; 64];
        let copy_len = pkt.len().min(64);
        buf[..copy_len].copy_from_slice(&pkt[..copy_len]);
        apply_checksum(&mut buf, checksum);

        if self.mode == ConnectionMode::Dongle24G {
            self.ensure_dongle_can_send()?;
        }

        self.raw_send_feature(&buf)?;
        if post_delay_ms > 0 {
            thread::sleep(Duration::from_millis(post_delay_ms));
        }
        Ok(())
    }

    fn query_cmd(
        &mut self,
        pkt: &[u8],
        checksum: ChecksumKind,
        send_delay_ms: u64,
        read_delay_ms: u64,
    ) -> Result<[u8; 64]> {
        let expected_opcode = pkt.first().copied().unwrap_or(0);
        let reply = self.query_raw_page(pkt, checksum, send_delay_ms, read_delay_ms)?;
        if reply[0] != expected_opcode {
            return Err(ProtocolError::OpcodeMismatch {
                expected: expected_opcode,
                actual: reply[0],
            });
        }
        Ok(reply)
    }

    fn query_raw_page(
        &mut self,
        pkt: &[u8],
        checksum: ChecksumKind,
        send_delay_ms: u64,
        read_delay_ms: u64,
    ) -> Result<[u8; 64]> {
        if send_delay_ms > 0 {
            thread::sleep(Duration::from_millis(send_delay_ms));
        }
        self.send_cmd(pkt, checksum, read_delay_ms)?;

        if self.mode == ConnectionMode::Dongle24G {
            self.ensure_dongle_can_read()?;
        }

        self.raw_get_feature()
    }

    fn poll_event(&mut self) -> Result<Option<[u8; 64]>> {
        let Some(ref ev) = self.event_dev else {
            return Ok(None);
        };
        let mut buf = [0u8; 65];
        let n = ev.read(&mut buf)?;
        if n == 0 {
            return Ok(None);
        }
        let mut out = [0u8; 64];
        if n == 64 {
            out.copy_from_slice(&buf[..64]);
        } else {
            let start = usize::from(buf[0] == 0x00 && n == 65);
            let copy_len = (n - start).min(64);
            out[..copy_len].copy_from_slice(&buf[start..start + copy_len]);
        }
        Ok(Some(out))
    }

    fn read_battery_status(&mut self) -> Result<(u8, bool)> {
        match self.mode {
            ConnectionMode::Usb => Ok((100, true)),
            ConnectionMode::Dongle24G => {
                let st = self.query_dongle_f7()?;
                Ok((st.battery_pct, st.is_online))
            }
            _ => Ok((100, true)),
        }
    }

    fn transport_metadata(&self) -> (u16, u16, Option<String>, String) {
        (
            self.vid,
            self.pid,
            self.product_string.clone(),
            self.interface_path.clone(),
        )
    }
}
