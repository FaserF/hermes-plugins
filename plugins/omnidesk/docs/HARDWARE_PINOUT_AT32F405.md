# Hardware Architecture & Pinout Analysis: GamaKay TK75 HE V2 ISO (`AT32F405 8KMKB`)


Reverse-engineered from the decrypted `TK75HEV2_ISO_keyboard_1.29.zip` (`resources/x1` -> `138,448` bytes) and `ry_upgrade.exe` (`RongYuan RY5088` platform).

---

## 1. Microcontroller & Silicon Overview


- **Main MCU:** **Artery Tek `AT32F405` Series** (ARM Cortex-M4F @ up to **216 MHz**, DSP + single-precision FPU, `256 KiB` Internal Flash, `96 KiB + 6 KiB` SRAM).
- **Why `AT32F405` (and why stock Upstream QMK `master` does not compile out-of-the-box):**
  - Unlike `STM32F401/F411` (Full-Speed 12 Mbps USB only -> max `1000 Hz` polling), the `AT32F405` integrates an **on-chip USB 2.0 High-Speed (480 Mbps) PHY** mapped at `OTGHS` (`0x40040000`).
  - This enables **true 8000 Hz (`125 µs` USB 2.0 microframe)** polling (`bInterval = 1` HS microframe) without external ULPI transceiver chips.
  - Note: `"https://qmk.top/"` is RongYuan's proprietary WebHID configurator that speaks the 64-byte `RY5088` vendor protocol (`0xFFFF:0x0002`), **not** open-source QMK/VIA (`0xFF60:0x61`).


---

## 2. Internal Flash Memory Map & Bootloader Safety Boundary


| Flash Address Range | File Offset | Size | Region & Purpose |
| :--- | :--- | :--- | :--- |
| `0x0800_0000 – 0x0800_4FFF` | `0x0000 – 0x4FFF` | `20 KiB` | **PROTECTED USB HID IAP Bootloader** (`"USB KEYBOARD BOOT"`, `VID 0x3151`, `PID 0x502A`, `Usage Page 0xFF01:0x0001`). Initial `SP = 0x20004EB0`, `Reset_Handler = 0x080002C1`. **NEVER ERASE OR WRITE.** |
| `0x0800_5000 – 0x0800_51FF` | `0x5000 – 0x51FF` | `512 B` | **Application Partition Tag Header**. Starts with exact 16-byte ASCII magic `"AT32F405 8KMKB  "` (`41 54 33 32 46 34 30 35 20 38 4B 4D 4B 42 20 20`) padded with `0x00`. Verified by Bootloader at `0x08000444` / `0x0800136C` before booting. |
| `0x0800_5200 – 0x0800_53FF` | `0x5200 – 0x53FF` | `512 B` | **Application Cortex-M4 Vector Table** (`SCB->VTOR = 0x08005200`). In `v1.29`: `SP = 0x20018AE0`, `Reset_Handler = 0x08005501`. |
| `0x0800_5400 – 0x0802_1CCF` | `0x5400 – 0x21CCF` | `~114 KiB` | **Application Code, `.rodata` Key/LED Tables, and Keil LZ77-packed `.data`** (`VID 0x3151`, `PID 0x5030`, `bcdDevice = 0x0506` in `v1.29` vs `0x0503` factory). |
| `0x0802_2000 – 0x0803_FFFF` | — | `~120 KiB` | Free internal Flash & internal calibration backup pages. |

### `resources/x1` Firmware Container Format (Cracked from `ry_upgrade.exe` `0x5F22C9`)

`ry_upgrade.exe` obfuscates the raw Deflate stream by splicing two 202-byte random byte blocks right inside the first and last byte:

```text
x1 = [ deflate[0] ] + [ 202 random bytes ] + deflate[1 .. N-1] + [ 202 random bytes ] + [ deflate[N-1] ]
```

Stripping `[1..203]` and `[len-203..len-1]` and running standard Raw Deflate (`RFC 1951`, no zlib header) produces the exact `138,448`-byte image (`ry-firmware-tools decrypt-x1`).

---

## 3. Mapped `AT32F405` Peripheral Subsystems


Literal-pool and register-offset analysis across `0x08005200..0x08021CD0` maps every hardware subsystem of the TK75 HE V2 ISO:

| Peripheral Base | Register Offsets Seen | Subsystem Function on TK75 HE V2 |
| :--- | :--- | :--- |
| `0x4004_0000` (`OTGHS`) | `+0x000`, `+0x804` (`DSTS`), `+0xE00` (`PCGCCTL`) | **USB 2.0 High-Speed (480 Mbps)** controller & internal HS PHY driving `EP0`, Boot/NKRO Keyboard, Media/Vendor Events (`MI_01`), and 64B Feature Config (`MI_02`) at **8000 Hz**. |
| `0x4001_2000` (`ADC1`) + `0x4002_6000` (`DMA1`) | `ADC1->ODT (+0x4C)`, `DMA1 Ch1..7` | **82-Key Linear Hall-Effect Sensor Matrix**. `GPIOA`/`GPIOB`/`GPIOC` drive analog multiplexer (`HC4051`/`HC4067`) address bits while `ADC1` + `DMA1` sample per-switch magnetic flux continuously at `0.005 mm` resolution (`multiplier = 200`). |
| `0x4000_3800` (`SPI2`) | `+0x00`, `+0x0C` (`SPI2->DT`) | **External SPI NOR Flash & `PAN1080` 2.4 GHz / BLE Transceiver** (stores 4 onboard keymap profiles, macros, static lighting, and multi-frame GIF animations). |
| `0x4000_3C00` (`SPI3`) + `0x4002_6400` (`DMA2`) | `+0x00`, `+0x0C` (`SPI3->DT`) | **128×128 RGB565 TFT LCD (`ST7735` / display bridge)** & addressable per-key + side-bar ARGB LED bitstream via DMA. |
| `0x4000_2800` (`ERTC`) + `0x4000_7000` (`PWC`) | `+0x08` (`TIME`), `+0x0C` (`DATE`), `+0x24` (`CTRL`), `+0x3C..0x40` (`BPR`) | **Hardware Real-Time Clock** for the 128×128 TFT screen (`Opcode 0x28`) + battery-backed **Bootloader IAP Magic Register** (`BPR`) checked after soft reset (`Opcode 0xBA`). |
| `0x4001_3C00` (`EXINT`) | `+0x00`, `+0x08`, `+0x14` | **Quadrature Rotary Volume Knob** (A/B phases + push switch mapped to slots `90`, `91`, `92`) & low-power key wake interrupts. |
| `0x4002_0000..0x4002_1400` (`GPIOA..D, F`) | `CFGR`, `IDT`, `ODT`, `SCR` (`+0x18`) | Analog MUX select lines, USB/2.4G/BT mode slider sense, Win/Mac switch sense, TFT `DC`/`CS`/`RST`/`BL` control, and indicator LEDs. |

---

## 4. Brick-Proof Bootloader Recovery Guarantee


1. **Software Entry (Normal):** Sending Feature Report `0xBA` (or pressing `KC_BOOT` in `tk75hev2-open`) writes the IAP request value to `ERTC` backup domain and triggers `SCB->AIRCR = VECTKEY | SYSRESETREQ`. The `0x08000000` bootloader enumerates as `VID 0x3151, PID 0x502A` (`"USB KEYBOARD BOOT"`).
2. **Automatic Header Fail-Safe:** During USB IAP upgrades, the bootloader erases `0x08005000` **first** and writes the `"AT32F405 8KMKB  "` tag header (`0x08005000`) **last** (or invalidates it if interrupted). If power is lost mid-update, `[0x08005000] != "AT32F405 8KMKB  "`, so the MCU stays permanently in USB HID IAP Bootloader mode (`0x3151:0x502A`) on next plug-in and can always be reflashed over USB with stock `1.29` or `tk75hev2-open`.
3. **Key-Hold Bootloader Entry:** Holding **`Esc`** (Matrix Slot `0`) while plugging in the USB-C cable (with mode switch set to **USB Wired**) forces the `0x08000000` bootloader to remain in IAP mode before jumping to `0x08005200`.
