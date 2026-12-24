# SPDX-License-Identifier: MIT
# Interactive Developer Install Script for `gamakay_lamparray.inf`
# SAFETY: Never runs automatically; requires explicit interactive confirmation and Administrator elevation.

$ErrorActionPreference = "Stop"

Write-Host "=== GamaKay TK75 HE V2 - Windows 11 Dynamic Lighting UMDF2 Driver Installer ===" -ForegroundColor Cyan
Write-Host "NOTE: Userspace Dynamic Lighting (Windows Accent, DXGI Ambilight, WASAPI Audio)"
Write-Host "      already works out-of-the-box via `gamakay-daemon` WITHOUT installing any driver!"
Write-Host "      Only install this virtual UMDF2 HID driver if you want the keyboard listed"
Write-Host "      directly inside Windows 11 Settings -> Personalization -> Dynamic Lighting."
Write-Host ""

$confirm = Read-Host "Type INSTALL to stage and create Root\GamakeyLampArray (or anything else to cancel)"
if ($confirm -cne "INSTALL") {
    Write-Host "Cancelled. No system changes were made." -ForegroundColor Yellow
    exit 0
}

$infPath = Join-Path $PSScriptRoot "..\gamakay_lamparray.inf"
$dllPath = Join-Path $PSScriptRoot "..\build\gamakay_lamparray.dll"

if (-not (Test-Path $dllPath)) {
    throw "Built driver binary not found at $dllPath. Build with -DBUILD_UMDF_DRIVER=ON and sign with a local dev cert first."
}

pnputil /add-driver $infPath /install
Write-Host "Driver package staged via pnputil. Use nefconw.exe or devcon.exe to instantiate Root\GamakeyLampArray:" -ForegroundColor Green
Write-Host "  nefconw.exe --create-device-node --hardware-id Root\GamakeyLampArray --class-name HIDClass --class-guid {745a17a0-74d3-11d0-b6fe-00a0c90f57da}"
