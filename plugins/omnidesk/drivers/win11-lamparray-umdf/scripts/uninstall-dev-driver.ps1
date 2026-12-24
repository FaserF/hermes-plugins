# SPDX-License-Identifier: MIT
# Interactive Developer Uninstall Script for `Root\GamakeyLampArray`

$ErrorActionPreference = "Stop"

$confirm = Read-Host "Type UNINSTALL to remove gamakay_lamparray.inf from the Windows Driver Store"
if ($confirm -cne "UNINSTALL") {
    Write-Host "Cancelled." -ForegroundColor Yellow
    exit 0
}

pnputil /enum-drivers | Select-String -Context 2,4 "Gamakey-OpenSoft"
Write-Host "Run: pnputil /delete-driver <oemXX.inf> /uninstall /force" -ForegroundColor Cyan
