# Open Home Assistant HID & Bridge Specification (`Gamakey-OpenSoft`)

This document defines the architecture and firmware-level HID interface enabling bidirectional **Home Assistant** integration for the **GamaKay TK75 HE V2 (ISO)**.

---

## 1. Two-Layer Architecture

1. **Firmware Layer (Open Vendor HID Sub-Protocol `0xB0`–`0xBF` + Stock Compatibility):**
   - **On Stock Firmware (`v1.29` / `RY5088`):** `gamakay-daemon` translates Home Assistant commands into native `RY5088` opcodes (`0x0F` RAM RGB / Zone Override, `0x07`/`0x08` Lighting, `0x04` Profile, `0x03` Polling, `0x25` 128×128 `RGB565` TFT Display cards, `0x28` Clock) and intercepts designated Smart-Home key/macro triggers.
   - **On Patched / Custom Open Firmware (`AT32F405`):** Interface `2` (`Usage Page 0xFFFF, Usage 0x0002`) natively implements **Vendor Opcodes `0xB0`–`0xBF`**, allowing any USB host (Windows PC, Linux Home Assistant box, Raspberry Pi, or ESP32-S3 USB Host) or BLE-GATT bridge to control the keyboard and receive **dedicated `KC_HA_01..KC_HA_32` Smart-Home key events** *without* injecting unwanted keystrokes into the active OS window.

2. **Bridge Layer (`gamakay-daemon` MQTT Auto-Discovery + Local REST/WS API):**
   - Connects to your Home Assistant MQTT broker (using DNS hostnames such as `homeassistant.local:1883`) and publishes **Home Assistant MQTT Auto-Discovery** (`homeassistant/<component>/gamakay_tk75hev2/<entity>/config`).
   - Exposes a local HTTP/WebSocket endpoint (`127.0.0.1:17890`) for instant local scripts, Tauri UI live status, or a custom Home Assistant integration.

---

## 2. Firmware-Side Open HID Sub-Protocol (`0xB0`–`0xBF`)

All packets are 64-byte HID Feature/Input reports on `Usage Page 0xFFFF, Usage 0x0002` using `ChecksumKind::Bit7` (`pkt[7] = 0xFF - (sum(pkt[0..7]) & 0xFF)`).

| Opcode | Name | Direction | Payload Layout |
| :--- | :--- | :--- | :--- |
| `0xB0` | `HA_GET_CAPABILITIES` | Host ↔ KB | Returns protocol rev (`1`), key count (`82`), side LEDs (`1`), TFT size (`128×128`), battery %, active mode (`0=USB, 1=2.4G, 2=BLE`) |
| `0xB1` | `HA_SET_ZONE_OVERLAY` | Host → KB | Non-destructive RAM LED overlay! `pkt[1]=overlay_id(0..7)`, `pkt[2]=effect(0=Solid,1=Blink,2=Pulse,3=Clear)`, `pkt[3..6]=R,G,B`, `pkt[6]=ttl_sec`, `pkt[8..24]=128-bit key mask` |
| `0xB2` | `HA_SCREEN_WIDGET` | Host → KB | Structured 128×128 screen state (title, value, icon ID, accent RGB, alert banner) rendered on-device or via `0x25` RGB565 frame |
| `0xB3` | `HA_KEY_EVENT` | KB → Host | **Asynchronous Input Report:** `pkt[0]=0xB3`, `pkt[1]=action_id(1..32 for KC_HA_01..32, 100=KnobCW, 101=KnobCCW, 102=KnobPress)`, `pkt[2]=event_type(1=Press, 2=Release, 3=LongPress, 4=DoubleTap)`, `pkt[3]=active_layer` |
| `0xB4` | `HA_TELEMETRY_REPORT` | KB → Host | Periodic/on-change report: `pkt[1]=battery_pct(0..100)`, `pkt[2]=charging(0/1)`, `pkt[3]=profile(0..3)`, `pkt[4]=os_mode`, `pkt[5]=ambient_temp_c` |

---

## 3. Home Assistant Auto-Discovery Entities

Device Identifier: `gamakay_tk75hev2_iso` (`GamaKay TK75 HE V2 ISO`, Manufacturer: `GamaKay / OpenSoft`).

| Entity ID | Domain | Capabilities |
| :--- | :--- | :--- |
| `light.tk75_main_rgb` | `light` | RGB color, brightness (`0..255`), effect list (all 26 hardware effects + `Win11 Dynamic Lighting`, `Windows Accent`, `Screen Ambilight`, `Audio Rhythm`) |
| `light.tk75_side_bar` | `light` | Independent RGB color, brightness, and side-bar effect (`Off`, `Solid`, `Breath`, `Neon`, `Wave`, `Snake`, `Music`) |
| `light.tk75_alert_overlay` | `light` | High-priority smart-home status overlay on configurable keys (e.g. `Esc` or `F1..F4` pulsing red when garage/door is open) |
| `select.tk75_profile` | `select` | Switch onboard profile (`Profile 1`..`Profile 4`) — e.g. switch to Rapid-Trigger Gaming profile automatically when Gaming PC launches a game |
| `select.tk75_polling_rate` | `select` | `125 Hz` .. `8000 Hz` |
| `text.tk75_screen_message` | `text` | Instant notification / sensor text rendered as a crisp `128×128 RGB565` card onto the keyboard's TFT LCD |
| `sensor.tk75_battery` | `sensor` | Battery level (`%`) & charging state |
| `sensor.tk75_lighting_owner`| `sensor` | Current RGB source (`Hardware`, `Windows 11 Dynamic Lighting`, `Home Assistant`, `Ambilight`, `Audio`) |
| `device_automation` (`trigger`) | `automation` | `kc_ha_01`..`kc_ha_32` (`button_short_press`, `button_long_press`) for triggering Home Assistant scenes/lights directly from keyboard keys |
