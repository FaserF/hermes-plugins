# Hardware, Wireless & Protocol Architecture: Akko 5075B Plus (ISO-DE)


Technical reverse-engineering and integration reference for the **Akko 5075B Plus** mechanical keyboard (`ISO-DE` layout, 75% + Rotary Knob + Side Lightbars) in **OmniDesk**.

---

## 1. Physical Hardware & Identification


| Parameter | Specification | Notes |
| :--- | :--- | :--- |
| **Model** | Akko 5075B Plus (ISO-DE) | 83-key 75% Gasket-mount Mechanical Keyboard + Quadrature Rotary Volume Knob + Lateral Side RGB Lightbars |
| **Layout** | **German ISO-DE** | Full ISO Enter (`Return`), Short Left Shift + `IntlBackslash` (`< > \|`), German legends (`Ä`, `Ö`, `Ü`, `ß`) |
| **ODM / Microcontroller Family** | **RongYuan (ROYUAN) / Yichip** | Vendor ID `0x3151` (`ROYUAN / Yichip Microelectronics`) |
| **Wireless RF Subsystem** | Tri-Mode 2.4 GHz + BLE 5.0 | Integrated multi-channel radio module supporting 3 Bluetooth devices + 1 proprietary 2.4 GHz RF dongle |
| **Physical Mode Switch** | 3-Way Rocker (Chassis Bottom) | `Top: Mac / Bluetooth` • `Middle: USB Wired` • `Bottom: 2.4 GHz Wireless / Battery` |
| **Key Shortcuts** | Profile & Mode Selection | `Fn + U`: Wired USB • `Fn + Y`: 2.4 GHz Dongle (Hold 3s to pair) • `Fn + E/R/T`: Bluetooth 1/2/3 • `Fn + Space`: Battery level indicator |

---

## 2. Bus Enumeration Profiles (USB, 2.4 GHz Dongle & Bluetooth LE)


Verified via live hardware interrogation on a Windows 11 workstation:

```mermaid
flowchart TD
    subgraph Host ["Fabian Gaming PC (Windows 11)"]
        OmniDesk["OmniDesk Daemon / CLI"]
    end

    subgraph Hardware ["Akko 5075B Plus (ISO-DE)"]
        MCU["RongYuan MCU (VID 0x3151)"]
        RF["Tri-Mode RF Transceiver"]
        Rotary["Rotary Volume Knob"]
        SideLED["Lateral Side Lightbars"]
        Matrix["82-Key ISO-DE Switch Matrix"]
    end

    subgraph Modes ["Operational Connection Modes"]
        USB["Mode 1: USB Wired (Middle Switch / Fn+U)\nPID: 0x4015 / 0x5002\nEndpoints: MI_00 Boot, MI_01 Events, MI_02 0xFFFF:0x0002"]
        RF24["Mode 2: 2.4 GHz Wireless Dongle (Bottom Switch / Fn+Y)\nReceiver VID: 0x3151 PID: 0x4011 (REV 0x0502)\nReports: F7 Dongle Status, 0x0F RAM RGB"]
        BLE["Mode 3: Bluetooth LE 5.0 (Top Switch / Fn+E,R,T)\nDev ID: BTHLE\\DEV_F4EE25F48ABC\nName: 5075BP-EU-1\nGATT: 0x180F Battery, 0x1812 HID, 0xFFF0 Vendor"]
    end

    MCU --> USB
    MCU --> RF24
    MCU --> BLE
    USB <-->|64-Byte HID Feature Reports| OmniDesk
    RF24 <-->|64-Byte HID Feature Reports| OmniDesk
    BLE <-->|WinRT GATT Services| OmniDesk
```


### Enumeration Details:


1. **2.4 GHz Wireless USB Receiver (`0x3151:0x4011`):**
   - **Bus Descriptor:** `Akko 2.4G Wireless Keyboard` (`REV_0502`)
   - `MI_00`: Boot Keyboard (`Usage Page 0x0001, Usage 0x0006`)
   - `MI_01`: Consumer Audio (`0x000C:0x0001`), System Control (`0x0001:0x0080`), NKRO (`0x0001:0x0006`), Mouse (`0x0001:0x0002`), Vendor Events (`0xFFFF:0x0001`)
   - `MI_02`: Vendor Configuration & Real-Time RAM RGB (`Usage Page 0xFFFF, Usage 0x0002`, 64-byte Feature Reports)


2. **Bluetooth Low Energy 5.0 (`F4:EE:25:F4:8A:BC`):**
   - **Advertising Name:** `5075BP-EU-1` (Profile 1, European ISO layout)
   - **Hardware ID:** `DEV_VID&023151_PID&4013_REV&0103_F4EE25F48ABC`
   - **GATT Services:**
     - `0x1800` (Generic Access)
     - `0x180A` (Device Information Service)
     - `0x180F` (Battery Service) -> Characteristic `0x2A19` (Battery Level `%`)
     - `0x1812` (HID-over-GATT)
     - `0xFFF0` (RongYuan Vendor OTA & Configuration Service)


---

## 3. QMK Firmware Analysis (PR #26395) & Why Flashing Violates Requirements


The user requested:
> *"wenn möglich und sinnvoll eine custom firmware (QMK) flashen und genereieren, für Akko gibts aufjedenfall einen fertigen PR von einem anderen usw... KEIN Feature verlust, alles von der originalen firmware muss noch gehen, inkl. Bluetooth, dongle, volume usw. Auch LEDs! Beachte ich kann die tastaturen nicht aufschrauben, also nicht kaputt machen."*

### Exhaustive Evaluation of QMK PR #26395:

We inspected upstream PR [`qmk/qmk_firmware#26395`](https://github.com/qmk/qmk_firmware/pull/26395) titled `"[Keyboard] Add Akko 5075B Plus"` submitted by `rijojohn85`:

1. **Explicit Wireless Incompatibility:**

   The author of PR #26395 states verbatim in the pull request description:
   > *"Bluetooth and 2.4GHz are deliberately out of scope — they are driven by a separate radio module behind a proprietary stack, so only wired USB is supported."*
   **Conclusion:** Flashing this QMK firmware immediately destroys all Bluetooth and 2.4 GHz dongle connectivity, directly violating the **"KEIN Feature Verlust"** requirement.

2. **Silicon / MCU Mismatch Risk (Brick Hazard):**
   - PR #26395 targets a **WB32** (Westberry Technology) ARM microcontroller with 96 MHz PCLK and specific ChibiOS WS2812 SPI divisor changes (`SCK = PCLK / WS2812_SPI_DIVISOR = 24`).
   - The physical board connected to the system enumerates under USB Vendor ID **`0x3151` (RongYuan / Yichip)** and exposes RongYuan `0xFFFF:0x0002` feature report descriptors with `REV_0502`.
   - Flashing a WB32 binary onto a RongYuan/Yichip board would overwrite the bootloader or vector table. Because the keyboard **cannot be opened with a screwdriver**, there is no access to physical BOOT0 test pads or SWD pins (`SWCLK`/`SWDIO`) for hardware recovery. Flashing community WB32 QMK would permanently brick the device.


3. **The Clean Solution — Native OmniDesk Driver:**

   Because the Akko 5075B Plus runs on the RongYuan platform, it already speaks the **exact same 64-byte HID Feature Report protocol** as the GamaKay TK75 HE V2:

   - Full 60 FPS RAM RGB streaming (`Opcode 0x0F`)
   - Onboard lighting presets (`Opcode 0x07` Main RGB, `Opcode 0x08` Side Lightbar)
   - Profile management (`Opcode 0x04`) and Polling rate (`Opcode 0x03`)
   - Rotary volume encoder handled natively over USB/BLE Consumer Control
   - Zero feature loss: 100% Bluetooth, 2.4 GHz dongle, and wired USB operation preserved.


---

## 4. Key Matrix & Lighting Geometry (ISO-DE 75%)


The Akko 5075B Plus features:

- **82 mechanical switch keys** (ISO-DE layout with vertical 2-row Enter key, `< > \|` next to left Shift)
- **1 rotary encoder push-button** (Volume Up / Down / Mute)
- **16 side-chassis ARGB LEDs** (8 Left, 8 Right) providing ambient desk glow


### Matrix Mapping Comparison:


| Key | Physical Coordinates | Matrix Slot | Notes |
| :--- | :--- | :--- | :--- |
| `Escape` | `Row 0, Col 0` | `0` | Standard Esc |
| `F1 .. F12` | `Row 0, Col 1..12` | `1 .. 12` | Function row |
| `Rotary Knob` | `Row 0, Col 13` | `90 (CCW), 91 (CW), 92 (Press)` | Volume - / + / Mute |
| `IntlBackslash` | `Row 3, Col 1` | `43` | German `< > \|` key |
| `Return` | `Row 2..3, Col 12` | `41` | ISO 2-row Return key |
| `Side Lightbar L` | Chassis Left (8 LEDs) | Controlled via `Opcode 0x08` | Lateral accent glow |
| `Side Lightbar R` | Chassis Right (8 LEDs) | Controlled via `Opcode 0x08` | Lateral accent glow |

---

## 5. Home Assistant Integration Map


Registered under parent device **`gaming_pc_fabian`** via MQTT Auto-Discovery:

| Entity ID | Domain | Name | State Topic | Function |
| :--- | :--- | :--- | :--- | :--- |
| `binary_sensor.akko_5075_online` | Binary Sensor | Akko 5075 Online | `omnidesk/gaming_pc/akko/online/state` | Real-time connectivity state (BLE / 2.4G / USB) |
| `sensor.akko_5075_battery` | Sensor | Akko 5075 Battery | `omnidesk/gaming_pc/akko/battery/state` | Battery % read from BLE GATT `0x180F` or Dongle `0xF7` |
| `sensor.akko_5075_connection` | Sensor | Akko 5075 Connection | `omnidesk/gaming_pc/akko/connection/state` | Active transport (`BluetoothLe`, `Dongle24G`, `Usb`) |
| `light.akko_5075_main_rgb` | Light | Akko 5075 Main RGB | `omnidesk/gaming_pc/akko/main_rgb/state` | Per-key matrix lighting, effects & Ambilight |
| `light.akko_5075_side_bar` | Light | Akko 5075 Side Bar | `omnidesk/gaming_pc/akko/side_bar/state` | Lateral chassis lightbar control |
