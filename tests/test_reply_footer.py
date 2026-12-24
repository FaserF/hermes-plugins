"""Unit tests for plugins/reply-footer."""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any

import pytest

from tests.conftest import load_plugin, load_submodule

rf_mod = load_plugin("reply-footer")
fmt_mod = load_submodule("reply-footer", "formatter")


class FakeCtx:
    def __init__(self) -> None:
        self.hooks: dict[str, Any] = {}

    def register_hook(self, name: str, fn: Any) -> None:
        self.hooks[name] = fn


def test_single_line_html_footer_and_no_markdown_leaks() -> None:
    footer = fmt_mod.format_reply_footer_html(
        "auto/smart",
        "google/gemini-3-pro",
        2.34,
        1450,
        num_calls=2,
    )
    assert footer == "<i>⚡ gemini-3-pro · 2 Steps · 2.3s · 1.4k tok</i>"
    assert "*" not in footer
    assert "_" not in footer
    assert "`" not in footer

    verbose = fmt_mod.format_reply_footer_html(
        "auto/<smart>",
        "agx/gemini",
        0.42,
        500,
        tokens_in=300,
        tokens_out=200,
        tokens_cached=50,
        verbose=True,
    )
    assert verbose.startswith("<i>⚡ ") and verbose.endswith("</i>")
    assert "&lt;smart&gt;" in verbose
    assert "420ms" in verbose


def test_strip_trailing_footers_idempotent() -> None:
    text = (
        "Antworttext mit **Inhalt**.\n\n"
        "_⚡ google-ai-ultra · 4 Steps · 23,0s_\n"
        "<i>⚡ gemini-3-pro · 1.2s · 900 tok</i>"
    )
    stripped = fmt_mod.strip_trailing_footers(text)
    assert stripped == "Antworttext mit **Inhalt**."
    assert fmt_mod.strip_trailing_footers(stripped) == stripped


def test_hooks_and_omniroute_sqlite_lookup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_file = tmp_path / "storage.sqlite"
    conn = sqlite3.connect(db_file)
    conn.execute(
        "CREATE TABLE call_logs (timestamp TEXT, status INTEGER, combo_name TEXT, provider TEXT, model TEXT, tokens_in INTEGER)"
    )
    conn.execute(
        "INSERT INTO call_logs VALUES ('2099-01-01T00:00:00', 200, 'auto/smart', 'vertex', 'gemini-3-flash', 120)"
    )
    conn.commit()
    conn.close()
    monkeypatch.setenv("OMNIROUTE_CALL_LOG_DB", str(db_file))
    monkeypatch.delenv("HERMES_FOOTER_VERBOSE", raising=False)

    ctx = FakeCtx()
    rf_mod.register(ctx)
    assert set(ctx.hooks.keys()) == {"post_api_request", "transform_llm_output", "on_session_reset"}

    ctx.hooks["post_api_request"](
        session_id="s1",
        model="auto/smart",
        response_model="gemini-3-flash",
        api_duration=1.5,
        started_at=1000.0,
        response={"usage": {"prompt_tokens": 120, "completion_tokens": 80}},
    )
    out = ctx.hooks["transform_llm_output"](
        response_text="Hallo Fabian!\n\n_⚡ old-footer_",
        session_id="s1",
        platform="telegram",
    )
    assert out == "Hallo Fabian!\n\n<i>⚡ gemini-3-flash · 1.5s · 200 tok</i>"

    ctx.hooks["post_api_request"](session_id="s2", model="auto/fast", api_duration=0.5, response={})
    ctx.hooks["on_session_reset"](session_id="s2")
    assert ctx.hooks["transform_llm_output"](response_text="Clean", session_id="s2", platform="telegram") is None
