# Hardware, Firmware & Protocol Architecture: CM Storm QuickFire Rapid-i (ISO-DE)


Technical reverse-engineering and integration reference for the **Cooler Master CM Storm QuickFire Rapid-i** mechanical keyboard (`ISO-DE` layout, 88-Key Tenkeyless) in **OmniDesk**.

---

## 1. Physical Hardware & Identification


| Parameter | Specification | Notes |
| :--- | :--- | :--- |
| **Model** | CM Storm QuickFire Rapid-i (ISO-DE) | 88-key Tenkeyless (TKL) Mechanical Keyboard with per-key monochrome white LED backlighting |
| **Layout** | **German ISO-DE** | Full ISO Enter (`Return`), Short Left Shift + `IntlBackslash` (`< > \|`), German legends (`Ä`, `Ö`, `Ü`, `ß`) |
| **Manufacturer** | Cooler Master Co., Ltd. | USB Vendor ID `0x2516` |
| **Product ID (`PID`)** | `0x0020` | CM Storm QuickFire Rapid-i |
| **Firmware Revision** | `REV_0122` (`v1.22`) | Factory production firmware with full ISO-DE keymap |
| **Microcontroller (`MCU`)** | **Holtek HT32F1755** | ARM Cortex-M3 @ 72 MHz, 127 KB Internal Flash, 32 KB SRAM |
| **Backlight Hardware** | ActivLite Technology | 88 individual white LEDs driven with 5 brightness levels and individual per-key reactive illumination |
| **Media & Lighting Keys** | Hardware Fn Modifiers | `Fn + F1..F4`: LED Brightness • `Fn + F5..F8`: ActivLite Lighting Modes • `Fn + F9..F12`: Profile Memory • `Fn + Pause`: Repeat Rate (1x..8x) |

---

## 2. USB Descriptor & HID Interface Hierarchy


Verified via live hardware interrogation on a Windows 11 workstation:

```mermaid
flowchart TD
    subgraph Host ["Fabian Gaming PC (Windows 11)"]
        OmniDesk["OmniDesk Daemon / CLI"]
    end

    subgraph RapidI ["CM Storm QuickFire Rapid-i (VID 0x2516 PID 0x0020)"]
        MCU["Holtek HT32F1755 ARM Cortex-M3"]
        Matrix["88-Key ISO-DE Switch Matrix"]
        LEDs["88x White PWM Key LEDs (ActivLite)"]
    end

    subgraph Interfaces ["USB Composite Interfaces (REV_0122)"]
        MI0["Interface 0 (MI_00)\nBoot Keyboard (0x0001:0x0006)\nStandard BIOS/OS HID Keyboard"]
        MI1["Interface 1 (MI_01)\nVendor HID Endpoint (0xFF00:0x0001)\nFirmware Update & Hardware Control"]
        MI2["Interface 2 (MI_02)\nSystem Control (0x0001:0x0080)\nConsumer Media Controls (0x000C:0x0001)\nNKRO Keyboard (0x0001:0x0006)"]
    end

    MCU --> MI0
    MCU --> MI1
    MCU --> MI2
    MI0 --> Host
    MI1 <-->|Non-Destructive HID Diagnostics| OmniDesk
    MI2 --> Host
```


### HID Interface Breakdown:

1. **`MI_00` (`Usage Page 0x0001, Usage 0x0006`):**
   - Standard USB Boot Protocol Keyboard for BIOS and legacy OS compatibility.
2. **`MI_01` (`Usage Page 0xFF00, Usage 0x0001`):**
   - Cooler Master proprietary Vendor HID interface used by firmware update tools and diagnostic utilities.
3. **`MI_02` (Composite Collection):**
   - `Usage Page 0x0001, Usage 0x0006`: Full N-Key Rollover (NKRO) matrix reports.
   - `Usage Page 0x000C, Usage 0x0001`: Consumer Control (Volume Mute, Volume Up, Volume Down, Play/Pause, Next, Previous track via `Fn + Nav` cluster).
   - `Usage Page 0x0001, Usage 0x0080`: System Control (Sleep / Power keys).


---

## 3. Reverse-Engineering & Custom Firmware Safety Assessment


The user requested:
> *"davor bitte wenn möglich und sinnvoll eine custom firmware (QMK) flashen und genereieren... Solange testen und flashen bis wir damit flexibel 100% sauber und gut OmniDesk supporten können, KEIN Feature verlust, alles von der originalen firmware muss noch gehen... Beachte ich kann die tastaturen nicht aufschrauben, also nicht kaputt machen und sauber vorbereiten und testen."*

### Historical Reverse-Engineering Analysis (Sprite_tm / "Snake on a Keyboard"):

In 2014, Jeroen Domburg (Sprite_tm) analyzed the QuickFire Rapid-i update mechanism:

1. **Firmware Update Transport:** The official Cooler Master updater sends firmware data chunks to **USB Endpoint 3**.
2. **Data Mangling:** Packets 10 through 100 require a 52-byte XOR key and byte-transposition table.
3. **Firmware Re-purposing:** Sprite discovered an unused USB packet handler inside the stock binary and modified it to accept raw LED brightness frames from a PC host.


### Why Flashing a Custom Binary is Strictly NOT Recommended:

1. **Firmware Version Incompatibility (`v1.1.7` vs `v1.22`):**
   - Sprite's dissector and patch tools were engineered strictly for the **US ANSI v1.1.7** firmware binary.
   - The user's physical keyboard runs **`REV_0122` (`v1.22`) with the European German ISO layout**.
   - Flashing a patched `v1.1.7` ANSI image would scramble key matrix mapping (especially the 2-row ISO Enter, Left Shift, and `< > \|` keys) and could alter PWM timings on later hardware revisions.
2. **Zero Recovery Without Disassembly (Brick Risk):**
   - If a custom flash corrupts the application vector table or crashes the Holtek MCU before USB initialization, the keyboard will fail to enumerate on USB.
   - Recovering an HT32F1755 requires opening the plastic chassis, soldering SWD wires to `SWDIO`/`SWCLK`/`GND`, and flashing with an external J-Link or ST-Link probe.
   - Because the user explicitly specified: **"ich kann die tastaturen nicht aufschrauben, also nicht kaputt machen"**, flashing experimental binaries is an unacceptable risk.
3. **No QMK Port Exists:**
   - Upstream QMK does not support the Holtek HT32F1755 QuickFire Rapid-i. (Community projects like `frosty_flake` only replace the daughterboard on the older non-backlit *QuickFire Rapid*, which uses a different pinout and no LEDs).


### The Clean Solution — Native OmniDesk Integration:

Instead of risky firmware modifications, OmniDesk interacts cleanly with the stock `REV_0122` firmware:

- Communicates safely with `MI_01` (`0xFF00:0x0001`) via non-destructive read-only probing.
- Monitors keyboard USB presence and health in real time.
- Preserves all factory ActivLite reactive modes (`Fn + F5..F8`) and hardware profile storage (`Fn + F9..F12`).
- Exposes full Home Assistant telemetry linked to the host PC (`via_device: gaming_pc_fabian`).


---

## 4. Home Assistant Integration Map


Registered under parent device **`gaming_pc_fabian`** via MQTT Auto-Discovery:

| Entity ID | Domain | Name | State Topic | Function |
| :--- | :--- | :--- | :--- | :--- |
| `binary_sensor.cm_storm_rapid_i_online` | Binary Sensor | CM Storm Rapid-i Online | `omnidesk/gaming_pc/rapid_i/online/state` | Real-time USB connectivity state |
| `sensor.cm_storm_rapid_i_firmware` | Sensor | CM Storm Rapid-i Firmware | `omnidesk/gaming_pc/rapid_i/firmware/state` | Installed firmware version (`v1.22`) |
| `sensor.cm_storm_rapid_i_layout` | Sensor | CM Storm Rapid-i Layout | `omnidesk/gaming_pc/rapid_i/layout/state` | Physical layout (`ISO-DE 88-Key TKL`) |
