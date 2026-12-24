"""Windows & OmniDesk permissions readiness inspector for Hermes Automations Tab 4."""

from __future__ import annotations

import ctypes
import os
import shutil
import sys
import time
from ctypes import wintypes
from pathlib import Path
from typing import Any


class _SystemPowerStatus(ctypes.Structure):
    _fields_ = [
        ("ACLineStatus", wintypes.BYTE),
        ("BatteryFlag", wintypes.BYTE),
        ("BatteryLifePercent", wintypes.BYTE),
        ("SystemStatusFlag", wintypes.BYTE),
        ("BatteryLifeTime", wintypes.DWORD),
        ("BatteryFullLifeTime", wintypes.DWORD),
    ]


class WindowsPermissionsInspector:
    """Reports read-only Windows automation capability and session-gate status."""

    def _check_user32_input(self) -> dict[str, Any]:
        available = False
        if sys.platform == "win32":
            user32 = getattr(ctypes, "windll", None)
            available = bool(user32 and hasattr(user32.user32, "SendInput") and hasattr(user32.user32, "EnumWindows"))
        return {
            "id": "win_user32_input",
            "label": "Win32 SendInput & UIAutomation",
            "granted": available,
            "platform": "windows",
            "detail": "Ready for media keys & window-title triggers" if available else "Non-Windows host",
        }

    def _check_audio_endpoint(self) -> dict[str, Any]:
        ready = sys.platform == "win32" and bool(getattr(ctypes, "windll", None))
        return {
            "id": "win_audio_endpoint",
            "label": "Windows Audio Endpoint Control",
            "granted": ready,
            "platform": "windows",
            "detail": "Master mute/media transport ready" if ready else "Requires Windows host",
        }

    def _check_startup_tray(self) -> dict[str, Any]:
        installed = False
        if sys.platform == "win32":
            appdata = os.getenv("APPDATA", "")
            if appdata:
                startup_dir = Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
                installed = any(startup_dir.glob("*omnidesk*")) or any(startup_dir.glob("*hermes*"))
        return {
            "id": "win_startup_tray",
            "label": "Startup & System Tray Registration",
            "granted": installed,
            "platform": "windows",
            "detail": "Registered in Windows Startup folder" if installed else "Not registered (optional)",
        }

    def _check_omnidesk_hid(self) -> dict[str, Any]:
        driver_inf = Path(os.getenv("OMNIDESK_DRIVER_INF", "")).is_file() if os.getenv("OMNIDESK_DRIVER_INF") else False
        tray_bin = shutil.which("omnidesk-tray") is not None or shutil.which("gamakay-daemon") is not None
        granted = driver_inf or tray_bin
        return {
            "id": "win_omnidesk_hid",
            "label": "OmniDesk HID / LampArray Driver",
            "granted": granted,
            "platform": "windows",
            "detail": "Daemon/driver detected" if granted else "No local OmniDesk daemon/INF detected",
        }

    def _check_battery_saver(self) -> dict[str, Any]:
        saver_active = False
        percent: int | None = None
        if sys.platform == "win32":
            status = _SystemPowerStatus()
            kernel32 = getattr(ctypes, "windll", None)
            if kernel32 and kernel32.kernel32.GetSystemPowerStatus(ctypes.byref(status)):
                saver_active = bool(status.SystemStatusFlag & 1)
                if status.BatteryLifePercent <= 100:
                    percent = int(status.BatteryLifePercent)
        return {
            "id": "win_battery_saver",
            "label": "Windows Battery Saver State",
            "granted": not saver_active,
            "platform": "windows",
            "battery_saver_active": saver_active,
            "battery_percent": percent,
            "detail": "Battery saver active (throttled)" if saver_active else "Normal power state",
        }

    def _check_telegram_gate(self) -> dict[str, Any]:
        required = os.getenv("TELEGRAM_APPROVAL_REQUIRED", "true").strip().lower() not in {"0", "false", "no"}
        return {
            "id": "telegram_approval_gate",
            "label": "Telegram Session Approval Gate",
            "granted": not required,
            "telegram_approval_required": required,
            "platform": "windows",
            "detail": "Manual Telegram approval required for remote control/wake"
            if required
            else "Session pre-approved",
        }

    def inspect(self) -> dict[str, Any]:
        """Return structured readiness snapshot matching Hermes Virtual Apps Tab 4."""
        checks = [
            self._check_user32_input(),
            self._check_audio_endpoint(),
            self._check_startup_tray(),
            self._check_omnidesk_hid(),
            self._check_battery_saver(),
            self._check_telegram_gate(),
        ]
        gate = checks[-1]
        return {
            "ts": int(time.time()),
            "platform": sys.platform,
            "telegram_approval_required": bool(gate["telegram_approval_required"]),
            "ha_configured": bool(os.getenv("HA_URL", "").strip()),
            "checks": checks,
            "summary": {
                "ready": sum(1 for c in checks if c["granted"]),
                "total": len(checks),
            },
        }
