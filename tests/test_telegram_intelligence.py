"""Unit tests for plugins/telegram-intelligence (excluding audit_worker)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from faserf_ai_core.telegram.bot_api9 import CopyButtonSpec
from faserf_ai_core.vector.embedder import TieredOnnxEmbedder

from tests.conftest import load_plugin, load_submodule

ti_mod = load_plugin("telegram-intelligence")
topic_mod = load_submodule("telegram-intelligence", "topic_ssot")
ctx_mod = load_submodule("telegram-intelligence", "context_enricher")
live_mod = load_submodule("telegram-intelligence", "live_cards")
notify_mod = load_submodule("telegram-intelligence", "ha_notify")


class FakeTgTransport:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self._next_id = 100

    async def __call__(self, method: str, payload: dict[str, Any]) -> dict[str, Any]:
        self.calls.append((method, dict(payload)))
        if method == "sendMessage":
            self._next_id += 1
            return {"ok": True, "result": {"message_id": self._next_id}}
        return {"ok": True, "result": True}


class FakePgConn:
    def __init__(self) -> None:
        self.executed: list[tuple[str, tuple[Any, ...]]] = []

    async def execute(self, sql: str, *args: Any) -> str:
        self.executed.append((sql, args))
        return "OK"


def test_ten_canonical_topics_from_env_and_yaml(tmp_path: Path) -> None:
    expected = {"infra", "code", "smarthome", "comms", "qa", "finance", "devices", "commute", "janitor", "assistant"}
    assert set(topic_mod.CANONICAL_TOPICS.keys()) == expected

    yaml_file = tmp_path / "topics.yaml"
    yaml_file.write_text("topics:\n  infra:\n    thread_id: 111\n  code: 222\n", encoding="utf-8")
    env_json = json.dumps({"code": 333, "qa": 444})
    mapping = topic_mod.get_topic_thread_map(env_json=env_json, config_path=yaml_file)
    assert mapping == {"infra": 111, "code": 333, "qa": 444}
    assert topic_mod.resolve_topic_slug("Docker container unhealthy") == "infra"
    assert topic_mod.resolve_topic_slug("Playwright e2e regression") == "qa"
    assert topic_mod.resolve_topic_slug("S6 Bahn Verspätung Regen") == "commute"
    assert topic_mod.resolve_topic_slug("💾 Selbstverbesserungs-Review") == "janitor"


async def test_ci_webhook_coalesces_failed_to_recovered_in_place() -> None:
    tg = FakeTgTransport()
    embedder = TieredOnnxEmbedder(http_url="http://127.0.0.1:9/unavailable", timeout_s=0.1)
    manager = live_mod.LiveCardManager(embedder=embedder)
    pipeline = notify_mod.NotificationPipeline(tg_call=tg, live_cards=manager)

    ev_fail_1 = live_mod.CiWebhookEvent(
        owner="FaserF", repo="demo-app", workflow="CI", status="failed", commit_sha="abcdef1234567890", run_url="https://example.invalid/1"
    )
    res1 = await pipeline.handle_ci_webhook(ev_fail_1, chat_id="12345")
    assert res1["should_edit"] is False
    assert res1["scope_key"] == "ci:faserf/demo-app"
    assert res1["topic_slug"] == "code"
    assert "❌ Failed" in res1["html"]

    ev_fail_2 = live_mod.CiWebhookEvent(
        owner="FaserF", repo="demo-app", workflow="CI", status="failed", commit_sha="1234567890abcdef"
    )
    res2 = await pipeline.handle_ci_webhook(ev_fail_2, chat_id="12345")
    assert res2["should_edit"] is True
    assert res2["occurrence_count"] == 2
    assert "×2" in res2["html"]

    ev_rec = live_mod.CiWebhookEvent(
        owner="FaserF", repo="demo-app", workflow="CI", status="recovered", is_qa=False
    )
    res3 = await pipeline.handle_ci_webhook(ev_rec, chat_id="12345")
    assert res3["should_edit"] is True
    assert "✅ Recovered" in res3["html"]
    assert res3["reaction"] == "✅"
    assert [m for m, _ in tg.calls] == ["sendMessage", "editMessageText", "editMessageText"]


async def test_janitor_review_suppressed_and_pinned_with_sha256_hash() -> None:
    pg = FakePgConn()
    tg = FakeTgTransport()
    embedder = TieredOnnxEmbedder(http_url="http://127.0.0.1:9/unavailable", timeout_s=0.1)
    manager = live_mod.LiveCardManager(embedder=embedder)
    pipeline = notify_mod.NotificationPipeline(tg_call=tg, live_cards=manager, pg_conn=pg)

    res1 = await pipeline.send_notification(
        notify_mod.NotificationRequest(
            title="💾 Selbstverbesserungs-Review",
            message="Skill-Patch für backup.md vorgeschlagen",
            chat_id="12345",
        )
    )
    assert res1["status"] == "pinned_to_janitor"
    assert res1["suppressed"] is True
    assert res1["changed"] is True
    assert any("telegram_auto_pins" in sql for sql, _ in pg.executed)
    assert [m for m, _ in tg.calls] == ["sendMessage", "pinChatMessage"]

    # Repeating identical entry should NOT trigger another DB write or Telegram edit.
    res2 = await manager.record_janitor_pin("💾 Selbstverbesserungs-Review", pg_conn=pg)
    assert res2["changed"] is False
    assert len(pg.executed) == 1


async def test_du_form_html_enrichment_coalescing_and_feedback_buttons(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HERMES_TOPIC_IDS_JSON", json.dumps({"infra": 555}))
    tg = FakeTgTransport()
    embedder = TieredOnnxEmbedder(http_url="http://127.0.0.1:9/unavailable", timeout_s=0.1)
    enricher = ctx_mod.ContextEnricher()

    async def _presence() -> str:
        return "Zuhause"

    async def _failing() -> str:
        raise RuntimeError("boom")

    enricher.register_provider("presence", _presence)
    enricher.register_provider("weather_pv", _failing)

    pipeline = notify_mod.NotificationPipeline(tg_call=tg, live_cards=live_mod.LiveCardManager(embedder=embedder), enricher=enricher)
    res1 = await pipeline.send_notification(
        notify_mod.NotificationRequest(
            title="Docker Hinweis",
            message="Bitte prüfen Sie Ihren Container-Status.",
            category="infra",
            topic="infra",
            chat_id="12345",
            copy_buttons=[CopyButtonSpec(label="📋 CMD", copy_text="docker ps")],
        )
    )
    assert res1["status"] == "sent"
    assert res1["triage_tier"] == "normal"
    assert re.search(r"\b(Sie|Ihnen|Ihr)\b", res1["html"]) is None
    assert "pr\u00fcfe" in res1["html"].lower() or "deinen" in res1["html"].lower()
    assert "<blockquote expandable>" in res1["html"]
    assert "Zuhause" in res1["html"]
    kb_rows = res1["reply_markup"]["inline_keyboard"]
    assert kb_rows[0][0]["copy_text"]["text"] == "docker ps"
    assert [b["text"] for b in kb_rows[-1]] == ["👍 Hilfreich", "⏰ 2h Snooze", "🔇 Weniger"]

    # Second identical alert coalesces into editMessageText with ×2
    res2 = await pipeline.send_notification(
        notify_mod.NotificationRequest(
            title="Docker Hinweis",
            message="Bitte prüfen Sie Ihren Container-Status.",
            category="infra",
            topic="infra",
            chat_id="12345",
        )
    )
    assert res2["status"] == "edited"
    assert res2["occurrence_count"] == 2
    assert "×2" in res2["html"]


def test_triage_tiers() -> None:
    assert ctx_mod.classify_triage_tier("OOM crashloop on prod server") == "urgent"
    assert ctx_mod.classify_triage_tier("Weekly digest report") == "digest"
    assert ctx_mod.classify_triage_tier("Thermostat updated to 21C") == "normal"
