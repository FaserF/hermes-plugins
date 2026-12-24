"""Deduplicated Telegram audit worker preventing bloat and stutter corruption."""

from __future__ import annotations

import hashlib
import logging
import re
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger("hermes.plugins.telegram_intelligence.audit")

_EXCLUDED_PREFIXES = (
    "[CONTEXT COMPACTION",
    "[SYSTEM",
    "[NON-INTERACTIVE CRON",
    "[PostgreSQL 18 + FalkorDB",
    "[PG19 Hybrid Memory Recall]",
)

# Collapses repeated word-stutter loops such as "reportedreportedreported..."
_STUTTER_RE = re.compile(r"\b([a-zA-ZäöüÄÖÜß]{4,24})\1{2,}\b")
_MAX_AUDIT_TEXT_LEN = 4000


def is_excluded_system_message(text: str) -> bool:
    """Return True for internal compaction/system blocks that must never bloat audit tables."""
    clean = (text or "").lstrip()
    if not clean:
        return True
    return any(clean.startswith(prefix) for prefix in _EXCLUDED_PREFIXES)


def sanitize_audit_text(text: str, *, max_len: int = _MAX_AUDIT_TEXT_LEN) -> str:
    """Remove stutter loops like ``reportedreported...`` and bound text length."""
    cleaned = _STUTTER_RE.sub(r"\1", (text or "").strip())
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    return cleaned[:max_len]


def compute_audit_hash(
    chat_id: str | int,
    thread_id: int | None,
    direction: str,
    text: str,
) -> str:
    """Compute canonical SHA-256 hash for idempotent audit deduplication."""
    norm = re.sub(r"\s+", " ", (text or "").strip().lower())
    payload = f"{chat_id}:{thread_id or 0}:{direction.lower()}:{norm}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


@dataclass(slots=True)
class AuditRecord:
    """Clean Telegram message log record ready for PG19 idempotent storage."""

    chat_id: str
    thread_id: int | None
    message_id: int
    direction: str  # "in" | "out"
    text: str
    content_hash: str
    sender_id: str = ""
    topic_slug: str = "assistant"


class AuditWorker:
    """Watermark- and SHA-256-deduplicated Telegram conversation audit writer."""

    def __init__(self, *, max_text_len: int = _MAX_AUDIT_TEXT_LEN) -> None:
        self.max_text_len = max_text_len
        self._watermarks: dict[tuple[str, int], int] = {}

    def get_watermark(self, chat_id: str | int, thread_id: int | None) -> int:
        """Return last audited ``message_id`` watermark for ``(chat_id, thread_id)``."""
        return self._watermarks.get((str(chat_id), int(thread_id or 0)), 0)

    def _advance_watermark(self, chat_id: str, thread_id: int | None, message_id: int) -> None:
        key = (chat_id, int(thread_id or 0))
        if message_id > self._watermarks.get(key, 0):
            self._watermarks[key] = message_id

    async def load_watermark(self, pg_conn: Any, chat_id: str | int, thread_id: int | None) -> int:
        """Load the persisted max ``message_id`` watermark from PostgreSQL."""
        if pg_conn is None:
            return self.get_watermark(chat_id, thread_id)
        row = await pg_conn.fetchrow(
            "SELECT COALESCE(MAX(message_id), 0) AS max_id "
            "FROM telegram_messages_log WHERE chat_id = $1 AND COALESCE(thread_id, 0) = $2;",
            str(chat_id),
            int(thread_id or 0),
        )
        max_id = int(row["max_id"]) if row and row.get("max_id") is not None else 0
        self._advance_watermark(str(chat_id), thread_id, max_id)
        return self.get_watermark(chat_id, thread_id)

    async def audit_message(
        self,
        pg_conn: Any,
        *,
        chat_id: str | int,
        message_id: int,
        direction: str,
        raw_text: str,
        thread_id: int | None = None,
        sender_id: str = "",
        topic_slug: str = "assistant",
        embed_vector: list[float] | None = None,
    ) -> dict[str, Any]:
        """Filter, sanitize, watermark-check, and idempotently persist one message."""
        if is_excluded_system_message(raw_text):
            return {"status": "skipped", "reason": "excluded_system_block"}

        chat_key = str(chat_id)
        watermark = self.get_watermark(chat_key, thread_id)
        if message_id <= watermark:
            return {"status": "skipped", "reason": "below_watermark", "watermark": watermark}

        clean_text = sanitize_audit_text(raw_text, max_len=self.max_text_len)
        if not clean_text:
            return {"status": "skipped", "reason": "empty_after_sanitize"}

        content_hash = compute_audit_hash(chat_key, thread_id, direction, clean_text)
        source_id = f"tg:{chat_key}:{thread_id or 0}:{message_id}"
        chunk_id = f"tg_{content_hash[:16]}"

        if pg_conn is not None:
            await pg_conn.execute(
                "INSERT INTO telegram_messages_log "
                "(chat_id, thread_id, message_id, direction, sender_id, topic_slug, content, content_hash, created_at) "
                "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW()) "
                "ON CONFLICT (content_hash) DO NOTHING;",
                chat_key,
                thread_id,
                int(message_id),
                direction,
                str(sender_id or ""),
                topic_slug,
                clean_text,
                content_hash,
            )
            await pg_conn.execute(
                "INSERT INTO telegram_conversation_audits "
                "(chat_id, thread_id, message_id, direction, content_hash, summary, created_at) "
                "VALUES ($1, $2, $3, $4, $5, $6, NOW()) "
                "ON CONFLICT (content_hash) DO NOTHING;",
                chat_key,
                thread_id,
                int(message_id),
                direction,
                content_hash,
                clean_text[:500],
            )
            await pg_conn.execute(
                "INSERT INTO vector_sources (source_id, source_type, title, content_hash, updated_at) "
                "VALUES ($1, 'telegram_history', $2, $3, NOW()) "
                "ON CONFLICT (source_id) DO NOTHING;",
                source_id,
                f"Telegram {topic_slug} ({direction})",
                content_hash,
            )
            vec_literal = (
                "[" + ",".join(f"{v:.6f}" for v in embed_vector) + "]"
                if embed_vector
                else None
            )
            await pg_conn.execute(
                "INSERT INTO rag_chunks (chunk_id, source_type, source_id, title, content, metadata, embedding, created_at) "
                "VALUES ($1, 'telegram_history', $2, $3, $4, $5::jsonb, $6::vector(384), NOW()) "
                "ON CONFLICT (chunk_id) DO NOTHING;",
                chunk_id,
                source_id,
                f"Telegram {topic_slug} ({direction})",
                clean_text,
                f'{{"topic": "{topic_slug}", "direction": "{direction}", "content_hash": "{content_hash}"}}',
                vec_literal,
            )

        self._advance_watermark(chat_key, thread_id, int(message_id))
        return {
            "status": "stored",
            "message_id": int(message_id),
            "content_hash": content_hash,
            "chunk_id": chunk_id,
            "source_id": source_id,
            "text": clean_text,
        }


__all__ = [
    "AuditRecord",
    "AuditWorker",
    "compute_audit_hash",
    "is_excluded_system_message",
    "sanitize_audit_text",
]
