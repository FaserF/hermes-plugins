"""Unit tests for plugins/pgvector: recall suppression, ONNX bridge, feedback, compaction."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from tests.conftest import load_plugin, load_submodule

pgvector_mod = load_plugin("pgvector")
embedder_mod = load_submodule("pgvector", "embedder_bridge")
recall_mod = load_submodule("pgvector", "recall_formatter")
feedback_mod = load_submodule("pgvector", "preference_feedback")
retention_mod = load_submodule("pgvector", "retention_compactor")


class FakePgConn:
    """Minimal asyncpg-like mock capturing executed SQL and returning scripted rows."""

    def __init__(self, rows: list[dict[str, Any]] | None = None) -> None:
        self.rows = rows or []
        self.executed: list[tuple[str, tuple[Any, ...]]] = []

    async def fetch(self, sql: str, *args: Any) -> list[dict[str, Any]]:
        self.executed.append((sql, args))
        return list(self.rows)

    async def execute(self, sql: str, *args: Any) -> str:
        self.executed.append((sql, args))
        return "OK"


class FakeCtx:
    def __init__(self) -> None:
        self.provider: Any = None
        self.hooks: dict[str, Any] = {}

    def register_memory_provider(self, provider: Any) -> None:
        self.provider = provider

    def register_hook(self, name: str, fn: Any) -> None:
        self.hooks[name] = fn


def test_recall_bubble_suppressed_and_folded_html(monkeypatch: pytest.MonkeyPatch) -> None:
    assert recall_mod.should_emit_standalone_bubble() is False
    provider = pgvector_mod.PgVectorMemoryProvider()
    provider._last_recall_count = 3
    provider._last_recall_items = ["Prefer dark mode", "Use asyncpg"]
    assert provider.recall_status() is None

    monkeypatch.setenv("HERMES_TRACE_FOLDING", "0")
    assert provider.get_folded_recall_html() == ""

    provider._last_recall_count = 2
    provider._last_recall_items = ["Item <one>", "Item & two"]
    folded = provider.get_folded_recall_html(trace_folding=True)
    assert folded.startswith("<blockquote expandable>")
    assert "🧠 Kontext (2 Erinnerungen)" in folded
    assert "&lt;one&gt;" in folded
    assert "&amp; two" in folded
    assert "pgvector+graph" not in folded


def test_register_preserves_provider_and_hooks() -> None:
    ctx = FakeCtx()
    pgvector_mod.register(ctx)
    assert ctx.provider is not None
    assert ctx.provider.name == "pgvector"
    assert "telegram_callback_query" in ctx.hooks
    assert "telegram_message_reaction" in ctx.hooks
    schemas = {s["name"] for s in ctx.provider.get_tool_schemas()}
    assert {
        "pgvector_search",
        "pgvector_remember",
        "pgvector_forget",
        "pgvector_profile",
        "pgvector_dialectic",
        "pgvector_compact",
    } <= schemas


async def test_embedder_bridge_and_pg19_hybrid_rrf() -> None:
    bridge = embedder_mod.TieredEmbedderBridge(http_url="http://127.0.0.1:9/unavailable", timeout_s=0.1)
    emb = await bridge.embed_text_async("Docker Container Restart Backup")
    assert emb.dims == 384
    assert len(emb.vector) == 384
    assert emb.backend in ("onnx_http", "onnx_local", "lexical_hash")

    fused = bridge.fuse_ranks(["a", "b", "c"], ["b", "c", "d"])
    assert fused[0][0] == "b"

    sql = bridge.build_pg19_hybrid_sql(limit=5, source_type="infra_doc")
    assert "vector(384)" in sql
    assert "tsv_simple" in sql
    assert "plainto_tsquery('simple'" in sql
    assert "to_tsvector('german'" not in sql
    assert "similarity(" in sql
    assert "FULL OUTER JOIN" in sql

    fallback_sql = bridge.build_pg19_hybrid_sql(limit=5, source_type="infra_doc", use_tsv_column=False)
    assert "to_tsvector('simple', coalesce(content, ''))" in fallback_sql

    conn = FakePgConn(
        rows=[
            {
                "doc_id": "d1",
                "content": "Backup OK",
                "rrf_score": 0.032,
                "vector_score": 0.91,
                "lexical_score": 0.55,
                "metadata": {"category": "infra"},
            }
        ]
    )
    hits = await bridge.hybrid_search(conn, "Backup", limit=5)
    assert len(hits) == 1
    assert hits[0].doc_id == "d1"


async def test_preference_feedback_callbacks_and_reactions() -> None:
    conn = FakePgConn()

    up_res = await feedback_mod.handle_telegram_callback("fb:up:infra", pg_conn=conn, user_id="u1")
    assert up_res is not None
    assert up_res["status"] == "updated"
    assert up_res["action"] == "up"
    assert "dein" in up_res["reply_text"]
    assert "Sie" not in up_res["reply_text"]

    snooze_res = await feedback_mod.handle_telegram_callback("fb:snooze:smarthome", pg_conn=conn)
    assert snooze_res is not None
    assert snooze_res["snooze_until"] is not None

    less_res = await feedback_mod.handle_telegram_reaction("🔇", "commute", pg_conn=conn)
    assert less_res is not None
    assert less_res["recommended_tier"] == "digest"

    sql_dump = "\n".join(sql for sql, _ in conn.executed)
    assert "user_preference_weights" in sql_dump
    assert "semantic_preferences" in sql_dump
    assert len(conn.executed) == 6


async def test_retention_compaction_preserves_decisions_incidents_corrections() -> None:
    old_ts = datetime.now(tz=UTC) - timedelta(days=45)
    rows = [
        {
            "chunk_id": "dec1",
            "source_type": "decision",
            "content": "Always use PG19",
            "metadata": {},
            "created_at": old_ts,
        },
        {
            "chunk_id": "inc1",
            "source_type": "incident",
            "content": "OOM outage resolved",
            "metadata": {},
            "created_at": old_ts,
        },
        {
            "chunk_id": "cor1",
            "source_type": "correction",
            "content": "Use Du-Form always",
            "metadata": {},
            "created_at": old_ts,
        },
        {
            "chunk_id": "log1",
            "source_type": "routine_log",
            "content": "Heartbeat ok tick 1",
            "metadata": {"category": "ops"},
            "created_at": old_ts,
        },
        {
            "chunk_id": "log2",
            "source_type": "routine_log",
            "content": "Heartbeat ok tick 2",
            "metadata": {"category": "ops"},
            "created_at": old_ts,
        },
    ]
    conn = FakePgConn(rows=rows)
    bridge = embedder_mod.TieredEmbedderBridge(http_url="http://127.0.0.1:9/unavailable", timeout_s=0.1)
    report = await retention_mod.compact_routine_logs(conn, embedder=bridge)

    assert report.scanned_count == 5
    assert report.preserved_count == 3
    assert report.compacted_groups == 1
    assert report.removed_rows == 2
    assert len(report.summary_chunk_ids) == 1

    deletes = [args[0] for sql, args in conn.executed if sql.startswith("DELETE")]
    assert deletes == [["log1", "log2"]]
    upserts = [sql for sql, _ in conn.executed if "ON CONFLICT (chunk_id)" in sql]
    assert len(upserts) == 1
    assert "DO UPDATE SET" in upserts[0]

    # Async pgvector_compact helper works directly in running event loop
    compact_res = await retention_mod.pgvector_compact(conn, routine_days=30, embedder=bridge)
    assert compact_res["status"] == "completed"
    assert compact_res["removed"] == 2
