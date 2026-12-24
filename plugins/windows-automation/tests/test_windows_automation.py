"""Unit tests for the `windows-automation` Hermes plugin."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from unittest.mock import patch

PLUGIN_DIR = Path(__file__).resolve().parent.parent
if str(PLUGIN_DIR) not in sys.path:
    sys.path.insert(0, str(PLUGIN_DIR))

from engine import WindowsAutomationEngine, is_ad_title  # noqa: E402
from permissions_inspector import WindowsPermissionsInspector  # noqa: E402


def test_rule_load_save_and_toggle(tmp_path: Path) -> None:
    rules_file = tmp_path / "rules.json"
    eng = WindowsAutomationEngine(rules_file=rules_file)
    assert len(eng.rules) >= 3
    assert rules_file.is_file()

    toggled = eng.toggle_rule("win_rule_youtube_skip_ads", True)
    assert toggled is not None
    assert toggled["enabled"] is True

    reloaded = json.loads(rules_file.read_text(encoding="utf-8"))
    match = next(r for r in reloaded if r["id"] == "win_rule_youtube_skip_ads")
    assert match["enabled"] is True


def test_ad_keyword_matching_and_mute_restore(tmp_path: Path) -> None:
    assert is_ad_title("Advertisement") is True
    assert is_ad_title("  werbung ") is True
    assert is_ad_title("Spotify") is False
    assert is_ad_title("Daft Punk - Harder Better Faster Stronger") is False

    eng = WindowsAutomationEngine(rules_file=tmp_path / "rules.json")
    with patch("engine.send_vk_key", return_value=True) as mock_key:
        assert eng.inspect_window_titles(["Advertisement", "Chrome"]) is True
        assert eng.is_currently_muted is True
        assert mock_key.call_count == 1

        # Clear mute synchronously via direct action test.
        eng.execute_actions([{"type": "audio_unmute", "params": {"delay_ms": "0"}}], {})
        assert eng.is_currently_muted is False


def test_ha_call_requires_env_url(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.delenv("HA_URL", raising=False)
    monkeypatch.delenv("HA_TOKEN", raising=False)
    eng = WindowsAutomationEngine(rules_file=tmp_path / "rules.json")
    res = eng.execute_actions([{"type": "ha_call", "params": {"endpoint": "/api/services/light/turn_on"}}], {})
    assert res == [{"type": "ha_call", "ok": False}]


def test_run_rule_log_and_missing(tmp_path: Path) -> None:
    eng = WindowsAutomationEngine(rules_file=tmp_path / "rules.json")
    ok_res = eng.run_rule("win_rule_youtube_skip_ads")
    assert ok_res["ok"] is True
    missing = eng.run_rule("does_not_exist")
    assert missing["ok"] is False
    assert missing["error"] == "rule_not_found"


def test_permissions_inspector_schema(monkeypatch) -> None:
    monkeypatch.setenv("TELEGRAM_APPROVAL_REQUIRED", "true")
    snap = WindowsPermissionsInspector().inspect()
    assert snap["telegram_approval_required"] is True
    assert isinstance(snap["checks"], list)
    ids = {item["id"] for item in snap["checks"]}
    assert {
        "win_user32_input",
        "win_audio_endpoint",
        "win_startup_tray",
        "win_omnidesk_hid",
        "win_battery_saver",
        "telegram_approval_gate",
    }.issubset(ids)
    assert snap["summary"]["total"] == len(snap["checks"])
