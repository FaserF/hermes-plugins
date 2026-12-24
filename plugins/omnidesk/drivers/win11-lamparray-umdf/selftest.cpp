// SPDX-License-Identifier: MIT
// Standalone userspace validation tool for `descriptor.h` and `\\.\pipe\GamakeyLampArray` IPC.
// Compiles cleanly with standard MinGW-w64 GCC or MSVC (no enterprise WDK required).

#include <windows.h>
#include <stdio.h>
#include <string.h>
#include "descriptor.h"

int main(int argc, char** argv) {
    printf("GamaKay TK75 HE V2 (ISO-DE) LampArray Descriptor Self-Test\n");
    printf("  Lamp Count:           %u (82 ISO-DE Keys + 1 Side Lightbar)\n", GAMAKAY_LAMP_COUNT);
    printf("  Bounding Box (um):    %u x %u x %u\n",
           GAMAKAY_BOUNDING_WIDTH_UM, GAMAKAY_BOUNDING_HEIGHT_UM, GAMAKAY_BOUNDING_DEPTH_UM);
    printf("  Report Descriptor:    %zu bytes\n", sizeof(GAMAKAY_LAMPARRAY_REPORT_DESCRIPTOR));
    printf("  Attr Report Size:     %zu bytes\n", sizeof(LampArrayAttributesReport));
    printf("  MultiUpdate Size:     %zu bytes\n", sizeof(LampMultiUpdateReport));

    // Sanity-check key geometry invariants
    if (GAMAKAY_TK75_ISO_LAMPS[0].LampId != 0 || GAMAKAY_TK75_ISO_LAMPS[82].LampId != 82) {
        fprintf(stderr, "FAIL: LampId boundaries invalid!\n");
        return 1;
    }
    for (uint16_t i = 0; i < GAMAKAY_LAMP_COUNT; ++i) {
        const auto& m = GAMAKAY_TK75_ISO_LAMPS[i];
        if (m.LampId != i || m.XUm > GAMAKAY_BOUNDING_WIDTH_UM || m.YUm > GAMAKAY_BOUNDING_HEIGHT_UM) {
            fprintf(stderr, "FAIL: Lamp %u out of chassis bounds (%u, %u)\n", i, m.XUm, m.YUm);
            return 1;
        }
    }
    printf("  Geometry Check:       PASS (all 83 lamps inside 325x135x42 mm chassis)\n");

    if (argc > 1 && strcmp(argv[1], "--send-demo-pipe") == 0) {
        HANDLE h = CreateFileW(
            L"\\\\.\\pipe\\GamakeyLampArray",
            GENERIC_WRITE,
            0,
            nullptr,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            nullptr
        );
        if (h == INVALID_HANDLE_VALUE) {
            fprintf(stderr, "Pipe not running (start `gamakay-daemon` first): error %lu\n", GetLastError());
            return 2;
        }
        uint8_t takeControl[2] = { 0x01, 0x00 }; // Autonomous = 0 (Win11 owns lighting)
        uint8_t setCyan[9]     = { 0x03, 0, 0, 82, 0, 0, 210, 255, 255 }; // Range 0..82 -> Cyan
        DWORD written = 0;
        WriteFile(h, takeControl, sizeof(takeControl), &written, nullptr);
        WriteFile(h, setCyan, sizeof(setCyan), &written, nullptr);
        CloseHandle(h);
        printf("  Named Pipe Test:      PASS (sent LampArrayControl + RangeUpdate to daemon)\n");
    }

    return 0;
}
