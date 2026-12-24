#pragma once
// SPDX-License-Identifier: MIT
// Auto-generated 3D LampArray descriptor & geometry table for GamaKay TK75 HE V2 (ISO-DE)
// Conforms to USB HID Usage Tables v1.5 Section 26: Lighting and Illumination Page (0x59)

#include <stdint.h>

#pragma pack(push, 1)

static constexpr uint16_t GAMAKAY_LAMP_COUNT = 83;
static constexpr uint32_t GAMAKAY_BOUNDING_WIDTH_UM  = 325000; // 325.0 mm
static constexpr uint32_t GAMAKAY_BOUNDING_HEIGHT_UM = 135000; // 135.0 mm
static constexpr uint32_t GAMAKAY_BOUNDING_DEPTH_UM  = 42000;  //  42.0 mm
static constexpr uint32_t GAMAKAY_LAMP_ARRAY_KIND    = 1;      // LampArrayKindKeyboard
static constexpr uint32_t GAMAKAY_MIN_UPDATE_INTERVAL_US = 16666; // ~60 Hz

static constexpr uint8_t REPORT_ID_LAMP_ARRAY_ATTRIBUTES   = 0x01;
static constexpr uint8_t REPORT_ID_LAMP_ATTRIBUTES_REQUEST = 0x02;
static constexpr uint8_t REPORT_ID_LAMP_ATTRIBUTES_RESPONSE= 0x03;
static constexpr uint8_t REPORT_ID_LAMP_MULTI_UPDATE       = 0x04;
static constexpr uint8_t REPORT_ID_LAMP_RANGE_UPDATE       = 0x05;
static constexpr uint8_t REPORT_ID_LAMP_ARRAY_CONTROL      = 0x06;

static constexpr uint8_t MULTI_UPDATE_LAMP_CAPACITY = 8;
static constexpr uint8_t LAMP_UPDATE_COMPLETE_FLAG  = 0x01;

struct LampArrayAttributesReport {
    uint8_t  ReportId;                 // 0x01
    uint16_t LampCount;                // 83
    uint32_t BoundingBoxWidthInMicrometers;
    uint32_t BoundingBoxHeightInMicrometers;
    uint32_t BoundingBoxDepthInMicrometers;
    uint32_t LampArrayKind;            // 1 = Keyboard
    uint32_t MinUpdateIntervalInMicroseconds;
};

struct LampAttributesRequestReport {
    uint8_t  ReportId;                 // 0x02
    uint16_t LampId;
};

struct LampAttributesEntry {
    uint16_t LampId;
    uint32_t PositionXInMicrometers;
    uint32_t PositionYInMicrometers;
    uint32_t PositionZInMicrometers;
    uint32_t UpdateLatencyInMicroseconds;
    uint32_t LampPurposes;             // 0x01 = Control (Key), 0x02 = Accent (Underglow)
    uint8_t  RedLevelCount;
    uint8_t  GreenLevelCount;
    uint8_t  BlueLevelCount;
    uint8_t  IntensityLevelCount;
    uint8_t  IsProgrammable;
    uint8_t  InputBinding;             // USB HID Keyboard/Keypad Page (0x07) Usage ID
};

struct LampAttributesResponseReport {
    uint8_t             ReportId;      // 0x03
    LampAttributesEntry Attributes;
};

struct LampRgbiTuple {
    uint8_t RedUpdateChannel;
    uint8_t GreenUpdateChannel;
    uint8_t BlueUpdateChannel;
    uint8_t IntensityUpdateChannel;
};

struct LampMultiUpdateReport {
    uint8_t       ReportId;            // 0x04
    uint8_t       LampCount;           // 1..8
    uint8_t       LampUpdateFlags;     // Bit 0 = LampUpdateComplete
    uint16_t      LampIds[MULTI_UPDATE_LAMP_CAPACITY];
    LampRgbiTuple UpdateColors[MULTI_UPDATE_LAMP_CAPACITY];
};

struct LampRangeUpdateReport {
    uint8_t       ReportId;            // 0x05
    uint8_t       LampUpdateFlags;
    uint16_t      LampIdStart;
    uint16_t      LampIdEnd;
    LampRgbiTuple UpdateColor;
};

struct LampArrayControlReport {
    uint8_t ReportId;                  // 0x06
    uint8_t AutonomousMode;            // 1 = Firmware autonomous, 0 = Windows 11 Dynamic Lighting active
};

#pragma pack(pop)

struct StaticLampMeta {
    uint16_t LampId;
    uint32_t XUm;
    uint32_t YUm;
    uint32_t ZUm;
    uint32_t LatencyUs;
    uint32_t Purposes;
    uint8_t  InputBinding;
    uint8_t  RedLevels;
    uint8_t  GreenLevels;
    uint8_t  BlueLevels;
    uint8_t  IntensityLevels;
    uint8_t  Programmable;
};

static constexpr StaticLampMeta GAMAKAY_TK75_ISO_LAMPS[GAMAKAY_LAMP_COUNT] = {
    /* Lamp  0: Escape           (slot  0) */ { 0u, 8922u, 13997u, 0u, 12000u, 0x01u /* Control */, 41u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  1: Backquote        (slot  1) */ { 1u, 8922u, 38829u, 0u, 12000u, 0x01u /* Control */, 53u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  2: Tab              (slot  2) */ { 2u, 14444u, 59599u, 0u, 12000u, 0x01u /* Control */, 43u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  3: CapsLock         (slot  3) */ { 3u, 15719u, 80368u, 0u, 12000u, 0x01u /* Control */, 57u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  4: ShiftLeft        (slot  4) */ { 4u, 10621u, 101137u, 0u, 12000u, 0x01u /* Control */, 225u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  5: ControlLeft      (slot  5) */ { 5u, 10621u, 121906u, 0u, 12000u, 0x01u /* Control */, 224u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  6: F1               (slot  6) */ { 6u, 33987u, 13997u, 0u, 12000u, 0x01u /* Control */, 58u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  7: Digit1           (slot  7) */ { 7u, 28464u, 38829u, 0u, 12000u, 0x01u /* Control */, 30u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  8: KeyQ             (slot  8) */ { 8u, 39510u, 59599u, 0u, 12000u, 0x01u /* Control */, 20u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp  9: KeyA             (slot  9) */ { 9u, 42059u, 80368u, 0u, 12000u, 0x01u /* Control */, 4u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 10: IntlBackslash    (slot 10) */ { 10u, 31863u, 101137u, 0u, 12000u, 0x01u /* Control */, 100u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 11: MetaLeft         (slot 11) */ { 11u, 33562u, 121906u, 0u, 12000u, 0x01u /* Control */, 227u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 12: F2               (slot 12) */ { 12u, 53529u, 13997u, 0u, 12000u, 0x01u /* Control */, 59u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 13: Digit2           (slot 13) */ { 13u, 48007u, 38829u, 0u, 12000u, 0x01u /* Control */, 31u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 14: KeyW             (slot 14) */ { 14u, 59052u, 59599u, 0u, 12000u, 0x01u /* Control */, 26u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 15: KeyS             (slot 15) */ { 15u, 61601u, 80368u, 0u, 12000u, 0x01u /* Control */, 22u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 16: KeyZ             (slot 16) */ { 16u, 51405u, 101137u, 0u, 12000u, 0x01u /* Control */, 29u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 17: AltLeft          (slot 17) */ { 17u, 56503u, 121906u, 0u, 12000u, 0x01u /* Control */, 226u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 18: F3               (slot 18) */ { 18u, 73072u, 13997u, 0u, 12000u, 0x01u /* Control */, 60u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 19: Digit3           (slot 19) */ { 19u, 67549u, 38829u, 0u, 12000u, 0x01u /* Control */, 32u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 20: KeyE             (slot 20) */ { 20u, 78595u, 59599u, 0u, 12000u, 0x01u /* Control */, 8u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 21: KeyD             (slot 21) */ { 21u, 81144u, 80368u, 0u, 12000u, 0x01u /* Control */, 7u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 22: KeyX             (slot 22) */ { 22u, 70948u, 101137u, 0u, 12000u, 0x01u /* Control */, 27u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 23: F4               (slot 24) */ { 23u, 92614u, 13997u, 0u, 12000u, 0x01u /* Control */, 61u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 24: Digit4           (slot 25) */ { 24u, 87092u, 38829u, 0u, 12000u, 0x01u /* Control */, 33u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 25: KeyR             (slot 26) */ { 25u, 98137u, 59599u, 0u, 12000u, 0x01u /* Control */, 21u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 26: KeyF             (slot 27) */ { 26u, 100686u, 80368u, 0u, 12000u, 0x01u /* Control */, 9u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 27: KeyC             (slot 28) */ { 27u, 90490u, 101137u, 0u, 12000u, 0x01u /* Control */, 6u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 28: F5               (slot 30) */ { 28u, 117680u, 13997u, 0u, 12000u, 0x01u /* Control */, 62u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 29: Digit5           (slot 31) */ { 29u, 106634u, 38829u, 0u, 12000u, 0x01u /* Control */, 34u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 30: KeyT             (slot 32) */ { 30u, 117680u, 59599u, 0u, 12000u, 0x01u /* Control */, 23u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 31: KeyG             (slot 33) */ { 31u, 120229u, 80368u, 0u, 12000u, 0x01u /* Control */, 10u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 32: KeyV             (slot 34) */ { 32u, 110033u, 101137u, 0u, 12000u, 0x01u /* Control */, 25u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 33: F6               (slot 36) */ { 33u, 137222u, 13997u, 0u, 12000u, 0x01u /* Control */, 63u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 34: Digit6           (slot 37) */ { 34u, 126176u, 38829u, 0u, 12000u, 0x01u /* Control */, 35u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 35: KeyY             (slot 38) */ { 35u, 137222u, 59599u, 0u, 12000u, 0x01u /* Control */, 28u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 36: KeyH             (slot 39) */ { 36u, 139771u, 80368u, 0u, 12000u, 0x01u /* Control */, 11u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 37: KeyB             (slot 40) */ { 37u, 129575u, 101137u, 0u, 12000u, 0x01u /* Control */, 5u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 38: Space            (slot 41) */ { 38u, 135523u, 121906u, 0u, 12000u, 0x01u /* Control */, 44u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 39: F7               (slot 42) */ { 39u, 156765u, 13997u, 0u, 12000u, 0x01u /* Control */, 64u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 40: Digit7           (slot 43) */ { 40u, 145719u, 38829u, 0u, 12000u, 0x01u /* Control */, 36u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 41: KeyU             (slot 44) */ { 41u, 156765u, 59599u, 0u, 12000u, 0x01u /* Control */, 24u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 42: KeyJ             (slot 45) */ { 42u, 159314u, 80368u, 0u, 12000u, 0x01u /* Control */, 13u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 43: KeyN             (slot 46) */ { 43u, 149118u, 101137u, 0u, 12000u, 0x01u /* Control */, 17u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 44: F8               (slot 48) */ { 44u, 176307u, 13997u, 0u, 12000u, 0x01u /* Control */, 65u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 45: Digit8           (slot 49) */ { 45u, 165261u, 38829u, 0u, 12000u, 0x01u /* Control */, 37u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 46: KeyI             (slot 50) */ { 46u, 176307u, 59599u, 0u, 12000u, 0x01u /* Control */, 12u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 47: KeyK             (slot 51) */ { 47u, 178856u, 80368u, 0u, 12000u, 0x01u /* Control */, 14u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 48: KeyM             (slot 52) */ { 48u, 168660u, 101137u, 0u, 12000u, 0x01u /* Control */, 16u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 49: F9               (slot 54) */ { 49u, 201373u, 13997u, 0u, 12000u, 0x01u /* Control */, 66u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 50: Digit9           (slot 55) */ { 50u, 184804u, 38829u, 0u, 12000u, 0x01u /* Control */, 38u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 51: KeyO             (slot 56) */ { 51u, 195850u, 59599u, 0u, 12000u, 0x01u /* Control */, 18u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 52: KeyL             (slot 57) */ { 52u, 198399u, 80368u, 0u, 12000u, 0x01u /* Control */, 15u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 53: Comma            (slot 58) */ { 53u, 188203u, 101137u, 0u, 12000u, 0x01u /* Control */, 54u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 54: AltRight         (slot 59) */ { 54u, 212843u, 121906u, 0u, 12000u, 0x01u /* Control */, 230u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 55: F10              (slot 60) */ { 55u, 220915u, 13997u, 0u, 12000u, 0x01u /* Control */, 67u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 56: Digit0           (slot 61) */ { 56u, 204346u, 38829u, 0u, 12000u, 0x01u /* Control */, 39u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 57: KeyP             (slot 62) */ { 57u, 215392u, 59599u, 0u, 12000u, 0x01u /* Control */, 19u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 58: Semicolon        (slot 63) */ { 58u, 217941u, 80368u, 0u, 12000u, 0x01u /* Control */, 51u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 59: Period           (slot 64) */ { 59u, 207745u, 101137u, 0u, 12000u, 0x01u /* Control */, 55u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 60: Fn               (slot 65) */ { 60u, 232386u, 121906u, 0u, 12000u, 0x01u /* Control */, 0u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 61: F11              (slot 66) */ { 61u, 240458u, 13997u, 0u, 12000u, 0x01u /* Control */, 68u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 62: Minus            (slot 67) */ { 62u, 223889u, 38829u, 0u, 12000u, 0x01u /* Control */, 45u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 63: BracketLeft      (slot 68) */ { 63u, 234935u, 59599u, 0u, 12000u, 0x01u /* Control */, 47u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 64: Quote            (slot 69) */ { 64u, 237484u, 80368u, 0u, 12000u, 0x01u /* Control */, 52u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 65: Slash            (slot 70) */ { 65u, 227288u, 101137u, 0u, 12000u, 0x01u /* Control */, 56u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 66: ControlRight     (slot 71) */ { 66u, 251928u, 121906u, 0u, 12000u, 0x01u /* Control */, 228u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 67: F12              (slot 72) */ { 67u, 260000u, 13997u, 0u, 12000u, 0x01u /* Control */, 69u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 68: Equal            (slot 73) */ { 68u, 243431u, 38829u, 0u, 12000u, 0x01u /* Control */, 46u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 69: BracketRight     (slot 74) */ { 69u, 254477u, 59599u, 0u, 12000u, 0x01u /* Control */, 48u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 70: IntlRo           (slot 75) */ { 70u, 257026u, 80368u, 0u, 12000u, 0x01u /* Control */, 50u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 71: ShiftRight       (slot 76) */ { 71u, 259150u, 101137u, 0u, 12000u, 0x01u /* Control */, 229u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 72: ArrowLeft        (slot 77) */ { 72u, 274869u, 125518u, 0u, 12000u, 0x01u /* Control */, 80u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 73: Delete           (slot 78) */ { 73u, 285065u, 13997u, 0u, 12000u, 0x01u /* Control */, 76u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 74: Backspace        (slot 79) */ { 74u, 274020u, 38829u, 0u, 12000u, 0x01u /* Control */, 42u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 75: Enter            (slot 81) */ { 75u, 280817u, 69983u, 0u, 12000u, 0x01u /* Control */, 40u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 76: ArrowUp          (slot 82) */ { 76u, 294412u, 104749u, 0u, 12000u, 0x01u /* Control */, 82u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 77: ArrowDown        (slot 83) */ { 77u, 294412u, 125518u, 0u, 12000u, 0x01u /* Control */, 81u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 78: Home             (slot 85) */ { 78u, 313954u, 38829u, 0u, 12000u, 0x01u /* Control */, 74u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 79: PageUp           (slot 86) */ { 79u, 313954u, 59599u, 0u, 12000u, 0x01u /* Control */, 75u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 80: PageDown         (slot 87) */ { 80u, 313954u, 80368u, 0u, 12000u, 0x01u /* Control */, 78u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 81: ArrowRight       (slot 89) */ { 81u, 313954u, 125518u, 0u, 12000u, 0x01u /* Control */, 79u, 255u, 255u, 255u, 1u, 1u },
    /* Lamp 82: SideRGBLightbar  (underglow) */ { 82u, 162500u, 67500u, 21000u, 16000u, 0x02u /* Accent */, 0u, 255u, 255u, 255u, 1u, 1u }
};

// Standard Microsoft Windows 11 Dynamic Lighting HID Report Descriptor (Usage Page 0x59, Usage 0x01)
static constexpr uint8_t GAMAKAY_LAMPARRAY_REPORT_DESCRIPTOR[] = {
    0x05, 0x59,                         // Usage Page (Lighting and Illumination = 0x59)
    0x09, 0x01,                         // Usage (LampArray)
    0xA1, 0x01,                         // Collection (Application)

    // Report ID 1: LampArrayAttributesReport (Feature)
    0x85, REPORT_ID_LAMP_ARRAY_ATTRIBUTES,
    0x09, 0x02,                         //   Usage (LampArrayAttributesReport)
    0xA1, 0x02,                         //   Collection (Logical)
    0x09, 0x03,                         //     Usage (LampCount)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x27, 0xFF, 0xFF, 0x00, 0x00,       //     Logical Maximum (65535)
    0x75, 0x10,                         //     Report Size (16)
    0x95, 0x01,                         //     Report Count (1)
    0xB1, 0x03,                         //     Feature (Const, Var, Abs)
    0x09, 0x04,                         //     Usage (BoundingBoxWidthInMicrometers)
    0x09, 0x05,                         //     Usage (BoundingBoxHeightInMicrometers)
    0x09, 0x06,                         //     Usage (BoundingBoxDepthInMicrometers)
    0x09, 0x07,                         //     Usage (LampArrayKind)
    0x09, 0x08,                         //     Usage (MinUpdateIntervalInMicroseconds)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x27, 0xFF, 0xFF, 0xFF, 0x7F,       //     Logical Maximum (2147483647)
    0x75, 0x20,                         //     Report Size (32)
    0x95, 0x05,                         //     Report Count (5)
    0xB1, 0x03,                         //     Feature (Const, Var, Abs)
    0xC0,                               //   End Collection

    // Report ID 2: LampAttributesRequestReport (Feature)
    0x85, REPORT_ID_LAMP_ATTRIBUTES_REQUEST,
    0x09, 0x20,                         //   Usage (LampAttributesRequestReport)
    0xA1, 0x02,                         //   Collection (Logical)
    0x09, 0x21,                         //     Usage (LampId)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x27, 0xFF, 0xFF, 0x00, 0x00,       //     Logical Maximum (65535)
    0x75, 0x10,                         //     Report Size (16)
    0x95, 0x01,                         //     Report Count (1)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0xC0,                               //   End Collection

    // Report ID 3: LampAttributesResponseReport (Feature)
    0x85, REPORT_ID_LAMP_ATTRIBUTES_RESPONSE,
    0x09, 0x22,                         //   Usage (LampAttributesResponseReport)
    0xA1, 0x02,                         //   Collection (Logical)
    0x09, 0x21,                         //     Usage (LampId)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x27, 0xFF, 0xFF, 0x00, 0x00,       //     Logical Maximum (65535)
    0x75, 0x10,                         //     Report Size (16)
    0x95, 0x01,                         //     Report Count (1)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0x09, 0x23,                         //     Usage (PositionXInMicrometers)
    0x09, 0x24,                         //     Usage (PositionYInMicrometers)
    0x09, 0x25,                         //     Usage (PositionZInMicrometers)
    0x09, 0x27,                         //     Usage (UpdateLatencyInMicroseconds)
    0x09, 0x26,                         //     Usage (LampPurposes)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x27, 0xFF, 0xFF, 0xFF, 0x7F,       //     Logical Maximum (2147483647)
    0x75, 0x20,                         //     Report Size (32)
    0x95, 0x05,                         //     Report Count (5)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0x09, 0x28,                         //     Usage (RedLevelCount)
    0x09, 0x29,                         //     Usage (GreenLevelCount)
    0x09, 0x2A,                         //     Usage (BlueLevelCount)
    0x09, 0x2B,                         //     Usage (IntensityLevelCount)
    0x09, 0x2C,                         //     Usage (IsProgrammable)
    0x09, 0x2D,                         //     Usage (InputBinding)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x26, 0xFF, 0x00,                   //     Logical Maximum (255)
    0x75, 0x08,                         //     Report Size (8)
    0x95, 0x06,                         //     Report Count (6)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0xC0,                               //   End Collection

    // Report ID 4: LampMultiUpdateReport (Feature)
    0x85, REPORT_ID_LAMP_MULTI_UPDATE,
    0x09, 0x50,                         //   Usage (LampMultiUpdateReport)
    0xA1, 0x02,                         //   Collection (Logical)
    0x09, 0x03,                         //     Usage (LampCount)
    0x09, 0x55,                         //     Usage (LampUpdateFlags)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x25, 0x08,                         //     Logical Maximum (8)
    0x75, 0x08,                         //     Report Size (8)
    0x95, 0x02,                         //     Report Count (2)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0x09, 0x21,                         //     Usage (LampId)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x27, 0xFF, 0xFF, 0x00, 0x00,       //     Logical Maximum (65535)
    0x75, 0x10,                         //     Report Size (16)
    0x95, 0x08,                         //     Report Count (8)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    // 8 x RGBI tuples (32 bytes)
    0x09, 0x51, 0x09, 0x52, 0x09, 0x53, 0x09, 0x54,
    0x09, 0x51, 0x09, 0x52, 0x09, 0x53, 0x09, 0x54,
    0x09, 0x51, 0x09, 0x52, 0x09, 0x53, 0x09, 0x54,
    0x09, 0x51, 0x09, 0x52, 0x09, 0x53, 0x09, 0x54,
    0x09, 0x51, 0x09, 0x52, 0x09, 0x53, 0x09, 0x54,
    0x09, 0x51, 0x09, 0x52, 0x09, 0x53, 0x09, 0x54,
    0x09, 0x51, 0x09, 0x52, 0x09, 0x53, 0x09, 0x54,
    0x09, 0x51, 0x09, 0x52, 0x09, 0x53, 0x09, 0x54,
    0x15, 0x00,                         //     Logical Minimum (0)
    0x26, 0xFF, 0x00,                   //     Logical Maximum (255)
    0x75, 0x08,                         //     Report Size (8)
    0x95, 0x20,                         //     Report Count (32)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0xC0,                               //   End Collection

    // Report ID 5: LampRangeUpdateReport (Feature)
    0x85, REPORT_ID_LAMP_RANGE_UPDATE,
    0x09, 0x60,                         //   Usage (LampRangeUpdateReport)
    0xA1, 0x02,                         //   Collection (Logical)
    0x09, 0x55,                         //     Usage (LampUpdateFlags)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x25, 0x08,                         //     Logical Maximum (8)
    0x75, 0x08,                         //     Report Size (8)
    0x95, 0x01,                         //     Report Count (1)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0x09, 0x61,                         //     Usage (LampIdStart)
    0x09, 0x62,                         //     Usage (LampIdEnd)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x27, 0xFF, 0xFF, 0x00, 0x00,       //     Logical Maximum (65535)
    0x75, 0x10,                         //     Report Size (16)
    0x95, 0x02,                         //     Report Count (2)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0x09, 0x51,                         //     Usage (RedUpdateChannel)
    0x09, 0x52,                         //     Usage (GreenUpdateChannel)
    0x09, 0x53,                         //     Usage (BlueUpdateChannel)
    0x09, 0x54,                         //     Usage (IntensityUpdateChannel)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x26, 0xFF, 0x00,                   //     Logical Maximum (255)
    0x75, 0x08,                         //     Report Size (8)
    0x95, 0x04,                         //     Report Count (4)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0xC0,                               //   End Collection

    // Report ID 6: LampArrayControlReport (Feature)
    0x85, REPORT_ID_LAMP_ARRAY_CONTROL,
    0x09, 0x70,                         //   Usage (LampArrayControlReport)
    0xA1, 0x02,                         //   Collection (Logical)
    0x09, 0x71,                         //     Usage (AutonomousMode)
    0x15, 0x00,                         //     Logical Minimum (0)
    0x25, 0x01,                         //     Logical Maximum (1)
    0x75, 0x08,                         //     Report Size (8)
    0x95, 0x01,                         //     Report Count (1)
    0xB1, 0x02,                         //     Feature (Data, Var, Abs)
    0xC0,                               //   End Collection

    0xC0                                // End Collection (Application)
};
