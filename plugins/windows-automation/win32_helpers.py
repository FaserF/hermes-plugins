"""Win32 media/window helpers and default Tasker-compatible rules for `windows-automation`."""

from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes
from typing import Any

_user32 = ctypes.windll.user32 if sys.platform == "win32" else None

VK_VOLUME_MUTE = 0xAD
VK_VOLUME_DOWN = 0xAE
VK_VOLUME_UP = 0xAF
VK_MEDIA_NEXT_TRACK = 0xB0
VK_MEDIA_PREV_TRACK = 0xB1
VK_MEDIA_PLAY_PAUSE = 0xB3

GLOBAL_AD_TERMS: frozenset[str] = frozenset(
    {
        "advertisement",
        "ad",
        "ads",
        "sponsored",
        "sponsor",
        "werbung",
        "anzeige",
        "publicité",
        "publicite",
        "annonce",
        "publicidad",
        "anuncio",
        "pubblicità",
        "pubblicita",
        "reklam",
        "commercial",
    }
)


def send_vk_key(vk_code: int) -> bool:
    """Send a synthetic media or volume key event via Win32 user32."""
    if _user32 is None:
        return False
    _user32.keybd_event(vk_code, 0, 0, 0)
    _user32.keybd_event(vk_code, 0, 2, 0)
    return True


def is_ad_title(window_title: str) -> bool:
    """Return True when a visible window title exactly matches an ad indicator."""
    normalized = window_title.lower().strip()
    return bool(normalized) and normalized in GLOBAL_AD_TERMS


def enum_visible_titles() -> list[str]:
    """Enumerate visible top-level window titles on Windows."""
    if _user32 is None:
        return []
    titles: list[str] = []

    def _cb(hwnd: int, _lparam: int) -> bool:
        if _user32.IsWindowVisible(hwnd):
            length = _user32.GetWindowTextLengthW(hwnd)
            if length > 0:
                buf = ctypes.create_unicode_buffer(length + 1)
                _user32.GetWindowTextW(hwnd, buf, length + 1)
                titles.append(buf.value)
        return True

    cb_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    _user32.EnumWindows(cb_type(_cb), 0)
    return titles


def default_rules() -> list[dict[str, Any]]:
    """Return safe built-in opt-in Windows automation rules."""
    return [
        {
            "id": "win_rule_spotify_ad_silence",
            "name": "Spotify Windows Ad-Silence (Auto-Mute on Ads)",
            "enabled": True,
            "deviceType": "windows",
            "triggers": [
                {
                    "type": "window_title",
                    "params": {"process": "spotify", "keyword": "advertisement,werbung"},
                }
            ],
            "actions": [{"type": "audio_mute", "params": {"delay_ms": "0"}}],
        },
        {
            "id": "win_rule_youtube_skip_ads",
            "name": "YouTube Video Ad Activity Log",
            "enabled": False,
            "deviceType": "windows",
            "triggers": [{"type": "window_title", "params": {"process": "chrome,msedge", "keyword": "youtube"}}],
            "actions": [{"type": "log", "params": {"text": "YouTube active on Windows"}}],
        },
        {
            "id": "win_rule_home_night_mute",
            "name": "Windows Night Silence (Auto-Mute at 23:00)",
            "enabled": True,
            "deviceType": "windows",
            "triggers": [{"type": "time", "params": {"time": "23:00"}}],
            "actions": [{"type": "audio_mute", "params": {}}],
        },
    ]
