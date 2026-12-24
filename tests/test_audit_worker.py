"""Unit tests for plugins/telegram-intelligence/audit_worker.py."""

from __future__ import annotations

from typing import Any

from tests.conftest import load_submodule

audit_mod = load_submodule("telegram-intelligence", "audit_worker")


class FakeAuditPgConn:
    def __init__(self, max_id: int = 0) -> None:
        self.max_id = max_id
        self.executed: list[tuple[str, tuple[Any, ...]]] = []

    async def fetchrow(self, sql: str, *args: Any) -> dict[str, Any]:
        return {"max_id": self.max_id}

    async def execute(self, sql: str, *args: Any) -> str:
        self.executed.append((sql, args))
        return "OK"


def test_excludes_context_compaction_and_fixes_stutter() -> None:
    assert audit_mod.is_excluded_system_message("[CONTEXT COMPACTION — older messages summarized]") is True
    assert audit_mod.is_excluded_system_message("  [SYSTEM] internal tick") is True
    assert audit_mod.is_excluded_system_message("[PG19 Hybrid Memory Recall]\n- foo") is True
    assert audit_mod.is_excluded_system_message("Hallo, wie ist das Wetter?") is False

    stuttered = "Status reportedreportedreportedreportedreported ok"
    cleaned = audit_mod.sanitize_audit_text(stuttered)
    assert cleaned == "Status reported ok"


async def test_audit_worker_watermark_and_sha256_on_conflict() -> None:
    pg = FakeAuditPgConn(max_id=40)
    worker = audit_mod.AuditWorker()
    wm = await worker.load_watermark(pg, chat_id="12345", thread_id=77)
    assert wm == 40

    skip_sys = await worker.audit_message(
        pg,
        chat_id="12345",
        thread_id=77,
        message_id=41,
        direction="in",
        raw_text="[CONTEXT COMPACTION] ignore me",
    )
    assert skip_sys["status"] == "skipped"
    assert skip_sys["reason"] == "excluded_system_block"

    skip_old = await worker.audit_message(
        pg,
        chat_id="12345",
        thread_id=77,
        message_id=40,
        direction="in",
        raw_text="Already audited",
    )
    assert skip_old["status"] == "skipped"
    assert skip_old["reason"] == "below_watermark"

    stored = await worker.audit_message(
        pg,
        chat_id="12345",
        thread_id=77,
        message_id=42,
        direction="in",
        raw_text="Bug reportedreportedreportedreported in CI",
        topic_slug="code",
        embed_vector=[0.1] * 384,
    )
    assert stored["status"] == "stored"
    assert stored["text"] == "Bug reported in CI"
    assert worker.get_watermark("12345", 77) == 42

    sql_all = "\n".join(sql for sql, _ in pg.executed)
    assert "telegram_messages_log" in sql_all
    assert "telegram_conversation_audits" in sql_all
    assert "vector_sources" in sql_all
    assert "rag_chunks" in sql_all
    assert sql_all.count("ON CONFLICT") == 4
    assert "DO NOTHING" in sql_all
