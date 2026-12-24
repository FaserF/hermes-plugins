# RongYuan `RY5088` (`AT32F405`) USB HID Protocol Specification


This document specifies the complete wire protocol reverse-engineered from **GAMAKAY Driver v4** (`3.2.16`) and `ry_upgrade.exe` (`v1.29` / `V506`) for the **GamaKay TK75 HE V2 (ISO)**.

---

## 1. Hardware & USB Enumeration


| Field | Value | Notes |
| :--- | :--- | :--- |
| **USB Vendor ID (`VID`)** | `0x3151` (`12625`) | Yichip / RongYuan (ROYUAN) |
| **USB Product ID (`PID`)** | `0x5030` (`20528`) | Tri-Mode 8K RY5088 Family |
| **Control Interface** | `Interface 2` (`MI_02`) | Vendor HID Endpoint |
| **HID Usage Page** | `0xFFFF` | Vendor-Defined |
| **HID Usage** | `0x0002` | Configuration & Real-Time Streaming |
| **Report Size** | `64 bytes` (+ `1` Report ID byte `0x00` on Windows `HidD_SetFeature` / `HidD_GetFeature`) | Total 65-byte buffer passed to `hidapi` on Windows |
| **Main MCU (`RY5088`)** | **Artery Tek AT32F405** | ARM Cortex-M4F @ 216 MHz, 256 KB Flash (`0x08000000`), USB 2.0 High-Speed (8000 Hz) |
| **Wireless Co-Processor** | **Panchip PAN1080** (`PAN108KBRF`) | 2.4 GHz Proprietary + Bluetooth Low Energy 5.1 |
| **Integrated Display** | **128×128 px TFT LCD** | 16-bit `RGB565` Big-Endian pixel stream, 5 animation/image slots in external SPI Flash |

---

## 2. Framing, Transport & Checksums


All commands are transmitted as **64-byte HID Feature Reports** (`Report ID = 0x00`).
On Windows (`hidapi`), `send_feature_report` and `get_feature_report` take a **65-byte** slice where `buf[0] = 0x00` (Report ID) and `buf[1..65]` is the 64-byte `pkt[0..64]`.

### Checksum Modes (`ChecksumKind`)

1. **`Bit7` (Default for almost all commands):**

   ```text
   pkt[7] = 0xFF - (sum(pkt[0..7]) & 0xFF)
   ```

2. **`Bit8` (Used ONLY for `0x07` `SET_LEDPARAM` and `0x08` `SET_SLEDPARAM`):**

   ```text
   pkt[8] = 0xFF - (sum(pkt[0..8]) & 0xFF)
   ```

3. **`None` (Used for raw bootloader firmware data chunks):**

   No checksum byte modified.

### Request / Response Timing

- **Standard Configuration Read (`commonMsg`):**
  1. `send_feature_report([0x00, pkt[0..64]])`
  2. Wait `10 ms`
  3. `get_feature_report([0x00; 65])` -> verify `reply[0] == pkt[0]`
- **Configuration Write (`sendMsg` to Flash/EEPROM):**
  1. `send_feature_report([0x00, pkt[0..64]])`
  2. Wait `100 ms` (`vendorSleep`) after the final page so MCU Flash write completes cleanly.
- **Zero-Wait RAM Streaming (`Opcode 0x0F` RGB Sync & `Opcode 0x28` Clock):**

  Sent with `0 ms` inter-packet sleep directly into MCU SRAM (**zero Flash wear**).

---

## 3. Complete Opcode Table (`29ac6b74.js`)


| Opcode (Hex) | Dec | Name | Checksum | Direction & Payload Summary |
| :--- | :--- | :--- | :--- | :--- |
| `0x01` | `1` | `SET_RESET` | `Bit7` | Factory reset active profile (`2000 ms` settle time) |
| `0x03` / `0x83` | `3` / `131` | `SET/GET_REPORT` | `Bit7` | Polling rate at `pkt[2]`: `0=8000Hz`, `1=4000Hz`, `2=2000Hz`, `3=1000Hz`, `4=500Hz`, `5=250Hz`, `6=125Hz` |
| `0x04` / `0x84` | `4` / `132` | `SET/GET_PROFILE` | `Bit7` | Active onboard profile at `pkt[1]` (`0..3`) |
| `0x85` | `133` | `GET_LEDONOFF` | `Bit7` | Power-save LED state (`reply[1] == 1`) |
| `0x06` / `0x86` | `6` / `134` | `SET/GET_DEBOUNCE` | `Bit7` | Key debounce ms at `pkt[1]` |
| `0x07` / `0x87` | `7` / `135` | `SET/GET_LEDPARAM` | `Bit8` / `Bit7` | Main per-key lighting: `pkt[1]=mode(0..25)`, `pkt[2]=4-speed(0..4)`, `pkt[3]=brightness(0..4)`, `pkt[4]=(option<<4)\|colorFlag`, `pkt[5..8]=R,G,B` |
| `0x08` / `0x88` | `8` / `136` | `SET/GET_SLEDPARAM` | `Bit8` / `Bit7` | Side lightbar: `pkt[1]=mode(0..6)`, `pkt[2]=speed`, `pkt[3]=brightness`, `pkt[4]=flags`, `pkt[5..8]=R,G,B` |
| `0x09` / `0x89` | `9` / `137` | `SET/GET_KBOPTION` | `Bit7` | `pkt[1]=OS(0=Win,1=Mac,2=iOS,3=Android)`, `pkt[2]=fnLayer`, `pkt[3]=antiMistouch`, `pkt[4]=RTStab/25`, `pkt[5]=wasdSwap` |
| `0x0A` / `0x8A` | `10` / `138` | `SET/GET_KEYMATRIX` | `Bit7` | Keymap (`128 slots × 4 bytes = 512 bytes`) per profile; single-key (`pkt[2]=slot`) or paged (`pkt[2]=0xFF`, `pkt[3]=page`) |
| `0x0B` / `0x8B` | `11` / `139` | `SET/GET_MACRO` | `Bit7` | Hardware macro slot `pkt[1]`, 56-byte pages (`256 bytes` total: `u16_le repeat` + 4-byte event tuples) |
| `0x0C` / `0x8C` | `12` / `140` | `SET/GET_USERPIC` | `Bit7` | Static per-key RGB layer `pkt[1]` (`0..4`), `7 × 56-byte` pages (`126 slots × 3 RGB bytes`) |
| **`0x0F`** | **`15`** | **`SEND_SYNC_COLOR`** | **`Bit7`** | **Real-Time RAM RGB Stream:** `pkt[0]=0x0F, pkt[1]=1, pkt[2]=page(0..6), pkt[3]=56, pkt[4]=is_last(0/1)`, `pkt[8..64]=56 RGB bytes` |
| `0x10` / `0x90` | `16` / `144` | `SET/GET_FN` | `Bit7` | Fn layer remapping per OS (`pkt[1]=OS`, `pkt[2]=layer`) |
| `0x11` / `0x91` | `17` / `145` | `SET/GET_SLEEPTIME` | `Bit7` | `u16_le` seconds at `pkt[8..16]`: `[bt_sleep, 24g_sleep, bt_deep, 24g_deep]` |
| `0x12` | `18` | `SET_USERGIF` | `Bit7` | Per-key RGB animation frames |
| `0x17` / `0x97` | `23` / `151` | `SET/GET_AUTOOSEN` | `Bit7` | Auto Win/Mac OS detection (`pkt[1]=0/1`) |
| `0x1B` | `27` | `SET_MAGNETISM_REPORT` | `Bit7` | Enable/disable live analog sensor travel reporting (`pkt[1]=0/1`) |
| `0x1C` | `28` | `SET_MAGNETISM_CAL` | `Bit7` | Minimum (zero-travel) Hall-Effect calibration (`pkt[1]=0/1`) |
| `0x1E` | `30` | `SET_MAGNETISM_MAX_CAL`| `Bit7` | Maximum bottom-out Hall-Effect calibration (`pkt[1]=0/1`) |
| `0x22` | `34` | `SET_OLEDOPTION` | `Bit7` | TFT System Info: `pkt[8..10]=diskFreeGB`, `10..12=diskTotGB`, `12..14=memUsedGB`, `14..16=memTotGB`, `16=cpu%`, `17=cpuTempC`, `18..20=netUp`, `20..22=netDown` |
| `0x25` / `0xA5` | `37` / `165` | `SET/GET_TFTLCDDATA` | `Bit7` | 16-bit `RGB565` 128×128 TFT frame/GIF upload (`0xA5` header handshake + `0x25` 56-byte data chunks) |
| `0x27` | `39` | `SET_OLEDLANGUAGE` | `Bit7` | TFT UI language (`0=Chinese, 1=English`) |
| `0x28` | `40` | `SET_OLEDCLOCK` | `Bit7` | Sync RTC clock: `pkt[8]=year>>8, pkt[9]=year&0xFF, pkt[10]=month, pkt[11]=day, pkt[12]=hour, pkt[13]=min, pkt[14]=sec` |
| `0x65` / `0xE5` | `101`/ `229` | `SET/GET_MULTI_MAGNETISM`| `Bit7` | Hall-Effect parameter engine (see Section 4) |
| `0x80` | `128` | `GET_RF_VERSION` | `Bit7` | PAN1080 RF firmware version (`reply[2]<<8 \| reply[1]`) |
| `0x8F` | `143` | `GET_USB_VERSION` | `Bit7` | `WhoAmI`: `u32_le dev_id` at `reply[1..5]`, `u16_le usb_ver` at `reply[7..9]`, `supports_light_sync` at `reply[11]==1` |
| `0xAC` | `172` | `SET_FLASHCHIPERASE` | `Bit7` | External SPI Flash erase (`AA AA 55 55` ack) |
| `0xAD` | `173` | `GET_OLED_VERSION` | `Bit7` | TFT & SPI Flash firmware versions |
| `0xAE` | `174` | `GET_MLED_VERSION` | `Bit7` | Matrix LED sub-version |

---

## 4. Hall-Effect Multi-Magnetism Subcommands (`0x65` / `0xE5`)


Travel precision multiplier `M`:

- `usb_ver < 0x0300 (768)`: `M = 10` (`0.1 mm` units)
- `0x0300 <= usb_ver < 0x0500 (1280)`: `M = 100` (`0.01 mm` units)
- `usb_ver >= 0x0500 (1280)`: `M = 200` (`0.005 mm` units — used on `V500`–`V506` / `v1.29`!)


| Subcmd (`pkt[1]`) | Format | Description |
| :--- | :--- | :--- |
| `0` | `128 × u16_le` | Actuation press travel (`mm * M`, default `2.0 mm`) |
| `1` | `128 × u16_le` | Release lift travel (`mm * M`) |
| `2` | `128 × u16_le` | Rapid Trigger (`RT`) press sensitivity (`mm * M`) |
| `3` | `128 × u16_le` | Rapid Trigger (`RT`) lift sensitivity (`mm * M`) |
| `4` | `128 × u16_le` | `DKS` dynamic travel threshold (`mm * M`) |
| `5` | `128 × u8` | `MT` (Mod-Tap) hold threshold (`ms / 10`) |
| `6` | `128 × u16_le` | Bottom deadzone (`mm * M`) |
| `7` | `128 × u8` | Key mode (`bit7 = RT enabled`, `bits0..6`: `0=Normal, 2=DKS, 3=MT, 4=TGL_Hold, 5=TGL_Dots, 7=SnapTap/SOCD`) |
| `8` / `10` | `4 × u8` / key | `DKS` 4-stage trigger action bitmasks |
| `9` | `128 × u8` | `Snap-Tap (SOCD)` paired partner matrix index |
| `251` (`0xFB`) | `128 × u8` | Top deadzone (`mm * M`, supported when `usb_ver >= 0x0400`) |
| `252` (`0xFC`) | `128 × u8` | Magnetic switch profile ID (Phoenix Silent / Mercury Magnetic) |
| `254` (`0xFE`) | `128 × u16_le` | **Live per-key pressed travel** (`GET` only, real-time oscilloscope) |
| `255` (`0xFF`) | `128 × u16_le` | **Live raw Hall magnetic flux** (`GET` only) |

---

## 5. USB HID Bootloader Protocol (`0x08000000–0x08004FFF`)


- **Enter USB Bootloader (from Normal Mode):**

  `pkt = [0x7F, 0x55, 0xAA, 0x55, 0xAA, 0x00, 0x00, 0x82, 0...]` (`Bit7` checksum `0x82`).

- **Start Download (`checkIsCanStartUpgrade`):**

  `pkt[0]=0xBA, pkt[1]=0xC0, pkt[2..4]=chunk_count_u16_le, pkt[4..8]=payload_len_u32_le` (`Bit7` checksum).
  Payload starts at firmware image offset `0x5000` (`20480` bytes), preserving the 20 KB bootloader in `0x08000000–0x08004FFF`.

- **Stream Payload:**

  64-byte raw chunks with `ChecksumKind::None`, `10 ms` pacing.

- **Verify & Commit (`checkUpgradeIsSuccess`):**

  `pkt[0]=0xBA, pkt[1]=0xC2, pkt[2..4]=chunk_count_u16_le, pkt[4..8]=byte_sum_u32_le, pkt[8..12]=payload_len_u32_le`.
  Bootloader replies with `reply[4] == 0x55` on success and reboots into the new application at `0x08005000`.
