"""Windows Tasker-compatible Automation & Ad-Silence engine.

Modernized modular port of the desktop automation engine:
- Event, window-title, and time-based rules with safe JSON persistence
- Spotify / browser Ad-Silence auto-mute with timer-based volume restore
- Home Assistant service calls strictly via env (`HA_URL` / `HA_TOKEN`)
- Zero hardcoded hosts, IPs, credentials, or silent exception swallows
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from win32_helpers import (
    GLOBAL_AD_TERMS,
    VK_MEDIA_NEXT_TRACK,
    VK_MEDIA_PLAY_PAUSE,
    VK_MEDIA_PREV_TRACK,
    VK_VOLUME_MUTE,
    default_rules,
    enum_visible_titles,
    is_ad_title,
    send_vk_key,
)

logger = logging.getLogger("hermes.windows_automation")
DEFAULT_RULES_PATH = Path.home() / ".hermes" / "windows_automation_rules.json"

__all__ = [
    "GLOBAL_AD_TERMS",
    "WindowsAutomationEngine",
    "default_rules",
    "is_ad_title",
    "send_vk_key",
]


class WindowsAutomationEngine:
    """Tasker-compatible event, window-title, and time rule engine for Windows."""

    def __init__(self, rules_file: str | Path | None = None) -> None:
        env_path = os.getenv("WINDOWS_AUTOMATION_RULES_FILE", "").strip()
        self.rules_file = Path(rules_file) if rules_file else (Path(env_path) if env_path else DEFAULT_RULES_PATH)
        self.rules: list[dict[str, Any]] = []
        self.is_running = False
        self.is_currently_muted = False
        self._monitor_thread: threading.Thread | None = None
        self._unmute_timer: threading.Timer | None = None
        self.load_rules()

    def load_rules(self) -> list[dict[str, Any]]:
        """Load persisted rules JSON or initialize with defaults."""
        self.rules_file.parent.mkdir(parents=True, exist_ok=True)
        if self.rules_file.is_file():
            try:
                loaded = json.loads(self.rules_file.read_text(encoding="utf-8"))
                self.rules = loaded if isinstance(loaded, list) else default_rules()
            except (OSError, json.JSONDecodeError) as exc:
                logger.warning("Failed to parse %s (%s); loading defaults", self.rules_file, exc)
                self.rules = default_rules()
        else:
            self.rules = default_rules()
            self.save_rules()
        return self.rules

    def save_rules(self) -> None:
        """Persist current rules atomically to JSON."""
        self.rules_file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.rules_file.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self.rules, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        tmp.replace(self.rules_file)

    def toggle_rule(self, rule_id: str, enabled: bool | None = None) -> dict[str, Any] | None:
        """Enable, disable, or flip a rule by ID and persist."""
        for rule in self.rules:
            if rule.get("id") == rule_id:
                rule["enabled"] = (not bool(rule.get("enabled", True))) if enabled is None else bool(enabled)
                self.save_rules()
                return rule
        return None

    def run_rule(self, rule_id: str, extra_data: dict[str, Any] | None = None) -> dict[str, Any]:
        """Execute a rule's actions on demand and return per-step status."""
        for rule in self.rules:
            if rule.get("id") == rule_id:
                results = self.execute_actions(rule.get("actions", []), extra_data or {})
                return {"ok": all(r["ok"] for r in results), "rule_id": rule_id, "steps": results}
        return {"ok": False, "rule_id": rule_id, "error": "rule_not_found", "steps": []}

    def trigger_event(self, event_name: str, extra_data: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        """Dispatch an event to all enabled matching rules."""
        dispatched: list[dict[str, Any]] = []
        for rule in self.rules:
            if not rule.get("enabled", True):
                continue
            for trigger in rule.get("triggers", []):
                target = (trigger.get("params") or {}).get("eventName")
                if trigger.get("type") == "event" and target in {event_name, "*"}:
                    steps = self.execute_actions(rule.get("actions", []), extra_data or {})
                    dispatched.append({"rule_id": rule.get("id"), "steps": steps})
                    break
        return dispatched

    def execute_actions(self, actions: list[dict[str, Any]], extra_data: dict[str, Any]) -> list[dict[str, Any]]:
        """Execute a list of actions sequentially and return structured results."""
        results: list[dict[str, Any]] = []
        for action in actions:
            a_type = str(action.get("type") or "")
            params = action.get("params") if isinstance(action.get("params"), dict) else {}
            try:
                ok = self._execute_one(a_type, params, extra_data)
                results.append({"type": a_type, "ok": ok})
            except (OSError, ValueError, RuntimeError, urllib.error.URLError) as exc:
                logger.warning("Action %s failed: %s", a_type, exc)
                results.append({"type": a_type, "ok": False, "error": type(exc).__name__})
        return results

    def _execute_one(self, a_type: str, params: dict[str, Any], extra_data: dict[str, Any]) -> bool:
        if a_type == "audio_mute":
            if not self.is_currently_muted:
                send_vk_key(VK_VOLUME_MUTE)
                self.is_currently_muted = True
            return True
        if a_type == "audio_unmute":
            delay_ms = max(0, int(params.get("delay_ms", 0)))
            if delay_ms > 0:
                if self._unmute_timer:
                    self._unmute_timer.cancel()
                self._unmute_timer = threading.Timer(delay_ms / 1000.0, self._do_unmute)
                self._unmute_timer.start()
            else:
                self._do_unmute()
            return True
        if a_type == "media_next":
            return send_vk_key(VK_MEDIA_NEXT_TRACK)
        if a_type == "media_prev":
            return send_vk_key(VK_MEDIA_PREV_TRACK)
        if a_type == "media_play_pause":
            return send_vk_key(VK_MEDIA_PLAY_PAUSE)
        if a_type == "ha_call":
            return self._dispatch_ha_call(str(params.get("endpoint", "")), str(params.get("payload", "{}")), extra_data)
        if a_type == "webhook":
            return self._dispatch_webhook(str(params.get("url", "")), extra_data)
        if a_type == "log":
            logger.info("Automation log: %s", params.get("text", ""))
            return True
        return False

    def _do_unmute(self) -> None:
        if self.is_currently_muted:
            send_vk_key(VK_VOLUME_MUTE)
            self.is_currently_muted = False

    def _dispatch_ha_call(self, endpoint: str, payload_str: str, extra_data: dict[str, Any]) -> bool:
        ha_url = os.getenv("HA_URL", "").strip().rstrip("/")
        token = os.getenv("HA_TOKEN", "").strip()
        if not ha_url or not endpoint:
            logger.info("Skipping HA call: HA_URL or endpoint not configured")
            return False
        for key, value in extra_data.items():
            payload_str = payload_str.replace(f"%{key}", str(value))
        path = endpoint if endpoint.startswith("/") else f"/{endpoint}"
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        req = urllib.request.Request(f"{ha_url}{path}", data=payload_str.encode("utf-8"), headers=headers)
        with urllib.request.urlopen(req, timeout=5):
            return True

    def _dispatch_webhook(self, url: str, extra_data: dict[str, Any]) -> bool:
        if not url:
            return False
        req = urllib.request.Request(
            url, data=json.dumps(extra_data).encode("utf-8"), headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=5):
            return True

    def inspect_window_titles(self, titles: list[str]) -> bool:
        """Apply Ad-Silence muting/unmuting based on observed window titles."""
        matched = next((t for t in titles if is_ad_title(t)), None)
        if matched and not self.is_currently_muted:
            self.execute_actions([{"type": "audio_mute"}], {"title": matched})
            return True
        if not matched and self.is_currently_muted:
            self.execute_actions([{"type": "audio_unmute", "params": {"delay_ms": "300"}}], {})
        return False

    def start_background_monitor(self) -> None:
        if self.is_running:
            return
        self.is_running = True
        self._monitor_thread = threading.Thread(target=self._monitor_loop, daemon=True)
        self._monitor_thread.start()

    def stop_background_monitor(self) -> None:
        self.is_running = False
        if self._monitor_thread:
            self._monitor_thread.join(timeout=2)
        if self._unmute_timer:
            self._unmute_timer.cancel()
        if self.is_currently_muted:
            self._do_unmute()

    def _monitor_loop(self) -> None:
        while self.is_running:
            self.inspect_window_titles(enum_visible_titles())
            time.sleep(1.0)
