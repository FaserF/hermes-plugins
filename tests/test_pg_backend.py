"""Unit tests for plugins/pgvector/pg_backend.py and plugins/jarvis-fleet/__init__.py."""

from __future__ import annotations

import json
from typing import Any

from tests.conftest import load_plugin

pgvector_mod = load_plugin("pgvector")
jarvis_fleet_mod = load_plugin("jarvis-fleet")


class FakeCursor:
    """Sync psycopg-style mock cursor recording executed SQL statements."""

    def __init__(self, fetch_map: dict[str, list[tuple[Any, ...]]] | None = None) -> None:
        self.fetch_map = fetch_map or {}
        self.executed: list[tuple[str, Any]] = []
        self.rowcount = 0
        self._last_sql = ""

    def __enter__(self) -> FakeCursor:
        return self

    def __exit__(self, *_: Any) -> None:
        return None

    def execute(self, sql: str, params: Any = None) -> None:
        self.executed.append((sql, params))
        self._last_sql = sql
        if sql.startswith("DELETE FROM"):
            self.rowcount = 1
        else:
            self.rowcount = 0

    def fetchone(self) -> tuple[Any, ...] | None:
        rows = self.fetchall()
        return rows[0] if rows else None

    def fetchall(self) -> list[tuple[Any, ...]]:
        for marker, rows in self.fetch_map.items():
            if marker in self._last_sql:
                return list(rows)
        return []


class FakeSyncPgConn:
    """Sync psycopg-style mock connection with commit/close tracking."""

    def __init__(self, fetch_map: dict[str, list[tuple[Any, ...]]] | None = None) -> None:
        self.cur = FakeCursor(fetch_map=fetch_map)
        self.commits = 0
        self.closed = False

    def cursor(self) -> FakeCursor:
        return self.cur

    def commit(self) -> None:
        self.commits += 1

    def close(self) -> None:
        self.closed = True


def test_pgvector_tools_remember_profile_forget_real_sql() -> None:
    conn = FakeSyncPgConn(
        fetch_map={
            "FROM semantic_preferences": [("infra_ops", "backup_time", "03:00", 0.98)],
            "FROM episodic_logs": [("hermes:s1", "Fix backup", "Resolved", 1700000000.0)],
        }
    )
    provider = pgvector_mod.PgVectorMemoryProvider(pg_conn_factory=lambda: conn)

    remember_res = json.loads(
        provider.handle_tool_call(
            "pgvector_remember",
            {"content": "Always run nightly PG19 backups at 03:00", "category": "infra_ops", "key": "backup_time"},
        )
    )
    assert remember_res["status"] == "stored"
    assert remember_res["key"] == "backup_time"
    sql_dump = "\n".join(sql for sql, _ in conn.cur.executed)
    assert "INSERT INTO semantic_preferences" in sql_dump
    assert "valid_until = NULL" in sql_dump
    assert "INSERT INTO rag_chunks" in sql_dump
    assert "COALESCE(EXCLUDED.embedding, rag_chunks.embedding)" in sql_dump
    assert conn.commits >= 1

    # Sync pgvector_compact via tool dispatcher also works cleanly
    compact_res = json.loads(provider.handle_tool_call("pgvector_compact", {"routine_days": 30}))
    assert compact_res["status"] == "completed"

    profile_res = json.loads(provider.handle_tool_call("pgvector_profile", {"category": "infra_ops"}))
    assert profile_res["preferences"][0]["key"] == "backup_time"
    assert profile_res["recent_episodes"][0]["task_id"] == "hermes:s1"

    forget_res = json.loads(provider.handle_tool_call("pgvector_forget", {"identifier": "backup_time"}))
    assert forget_res["status"] == "deleted"
    assert forget_res["rows_removed"] == 2
    forget_sql = "\n".join(sql for sql, _ in conn.cur.executed)
    assert "DELETE FROM semantic_preferences" in forget_sql
    assert "DELETE FROM rag_chunks" in forget_sql


def test_sync_turn_filters_system_and_persists_episodic_and_fact() -> None:
    conn = FakeSyncPgConn()
    provider = pgvector_mod.PgVectorMemoryProvider(pg_conn_factory=lambda: conn)
    provider.initialize("sess-1", user_id="owner", agent_identity="hermes")

    provider.sync_turn("[CONTEXT COMPACTION] summary block", "Assistant reply long enough to store here.")
    provider.sync_turn("[SYSTEM] cron tick", "Assistant reply long enough to store here.")
    assert conn.cur.executed == []

    provider.sync_turn(
        "Merke dir bitte: Ich bevorzuge kurze Statusmeldungen auf Deutsch.",
        "Alles klar, ich habe das dauerhaft eingerichtet und verified.",
    )
    sql_dump = "\n".join(sql for sql, _ in conn.cur.executed)
    assert "INSERT INTO semantic_preferences" in sql_dump
    assert "INSERT INTO episodic_logs" in sql_dump
    assert "INSERT INTO user_preference_weights" in sql_dump
    assert provider.recall_status() is None


def test_on_delegation_and_jarvis_fleet_register() -> None:
    conn = FakeSyncPgConn()
    provider = pgvector_mod.PgVectorMemoryProvider(pg_conn_factory=lambda: conn)
    provider.on_delegation("Run pytest suite", "All 15 tests passed cleanly.", child_session_id="child-99")
    assert any("INSERT INTO episodic_logs" in sql for sql, _ in conn.cur.executed)

    class DummyCtx:
        pass

    jarvis_fleet_mod.register(DummyCtx())
