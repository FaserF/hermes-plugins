# Windows 11 Dynamic Lighting (`HID LampArray`, Usage Page `0x59`)

The stock GamaKay TK75 HE V2 (`VID 0x3151`, `PID 0x5030`) firmware exposes standard Boot Keyboard (`0x01:0x06`), Consumer/Vendor (`0xFFFF:0x0001`), and RY5088 Config (`0xFFFF:0x0002`) descriptors, **without** a USB `HID LampArray (0x59)` descriptor.

`Gamakey-OpenSoft` solves this at **three complementary tiers**:

1. **Tier 1 — Zero-Driver Userspace Engine (`gamakay-daemon`) — Ready Immediately:**
   - Reads your live Windows 11 Accent Palette (`Windows::UI::ViewManagement::UISettings`), GPU Desktop Duplication (`DXGI` Ambilight), and `WASAPI` Loopback Audio FFT, streaming 60 Hz per-key RGB frames to RAM via `Opcode 0x0F` (zero SPI Flash wear).
2. **Tier 2 — Virtual UMDF 2.x `HID LampArray` Bridge (`drivers/win11-lamparray-umdf`) — Native Windows Settings Integration on Stock Firmware:**
   - Registers a user-mode virtual HID device (`Root\GamakeyLampArray`) via Microsoft's inbox `mshidumdf.sys` mapper.
   - Exposes all **82 German ISO-DE keys** with exact physical micrometer coordinates (`325 × 135 × 42 mm` bounding box) + **Lamp 82 Side RGB Lightbar** (`LampPurpose = Accent`).
   - Forwards `LampMultiUpdateReport` (ID 4), `LampRangeUpdateReport` (ID 5), and `LampArrayControlReport` (ID 6) over `\\.\pipe\GamakeyLampArray` to `gamakay-daemon`.
3. **Tier 3 — True Hardware-Native USB `LampArray` (`firmware/tk75hev2-open`):**
   - Our clean-room open `AT32F405` firmware embeds `GAMAKAY_LAMPARRAY_REPORT_DESCRIPTOR` directly into the USB High-Speed composite descriptor so Windows 11, Linux, and macOS detect Dynamic Lighting **plug-and-play with zero host software or drivers**.

## Verifying the Descriptor & Pipe Locally (No WDK Required)

```powershell
cmake -S drivers/win11-lamparray-umdf -B drivers/win11-lamparray-umdf/build -G Ninja
cmake --build drivers/win11-lamparray-umdf/build
.\drivers\win11-lamparray-umdf\build\lamparray_ipc_selftest.exe
```
