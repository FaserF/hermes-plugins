"""30-day rolling vector compression preserving decisions, incidents, and corrections."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from faserf_ai_core.vector.retention import RetentionPolicy, build_compaction_summary  # noqa: E402

from .embedder_bridge import TieredEmbedderBridge  # noqa: E402

logger = logging.getLogger("hermes.plugins.pgvector.retention")

PROTECTED_SOURCE_TYPES = frozenset(
    {
        "decision",
        "incident",
        "correction",
        "user_fact",
        "architecture_decision",
        "semantic_preference",
        "compacted_summary",
    }
)

PROTECTED_TAGS = frozenset({"decision", "incident", "correction", "pinned", "protected", "permanent"})


@dataclass(slots=True)
class CompactionReport:
    """Outcome summary of one 30-day rolling vector compaction pass."""

    cutoff_iso: str
    scanned_count: int = 0
    preserved_count: int = 0
    compacted_groups: int = 0
    removed_rows: int = 0
    summary_chunk_ids: list[str] = field(default_factory=list)


def is_protected_entry(entry: dict[str, Any]) -> bool:
    """Return True when a record must be preserved permanently (never compacted away)."""
    source_type = str(entry.get("source_type") or "").strip().lower()
    if source_type in PROTECTED_SOURCE_TYPES:
        return True
    meta = entry.get("metadata") or {}
    if isinstance(meta, dict):
        if meta.get("pinned") or meta.get("protected") or meta.get("permanent"):
            return True
        kind = str(meta.get("kind") or meta.get("category") or "").strip().lower()
        if kind in PROTECTED_TAGS:
            return True
        tags = meta.get("tags") or []
        if isinstance(tags, (list, tuple, set)):
            if any(str(t).strip().lower() in PROTECTED_TAGS for t in tags):
                return True
    priority = str(entry.get("priority") or (meta.get("priority") if isinstance(meta, dict) else "") or "").lower()
    return priority in ("critical", "high", "urgent")


def _entry_bucket_key(entry: dict[str, Any]) -> str:
    """Group routine logs by category and calendar day for dense summary vectors."""
    meta = entry.get("metadata") or {}
    category = (
        str((meta.get("category") if isinstance(meta, dict) else None) or entry.get("source_type") or "routine")
        .strip()
        .lower()
    )
    created = entry.get("created_at")
    if isinstance(created, datetime):
        day = created.astimezone(UTC).strftime("%Y-%m-%d")
    else:
        day = str(created or "")[:10] or "undated"
    return f"{category}:{day}"


def _summary_chunk_id(bucket_key: str, source_ids: list[str]) -> str:
    digest = hashlib.sha256(f"{bucket_key}:{'|'.join(sorted(source_ids))}".encode()).hexdigest()[:16]
    return f"compact_{digest}"


async def compact_routine_logs(
    pg_conn: Any,
    *,
    policy: RetentionPolicy | None = None,
    embedder: TieredEmbedderBridge | None = None,
    now: datetime | None = None,
) -> CompactionReport:
    """Compact routine low-priority rows older than ``policy.routine_days`` into summary vectors."""
    active_policy = policy or RetentionPolicy(routine_days=30, group_days=60, promote_min_hits=3)
    ref_now = (now or datetime.now(tz=UTC)).astimezone(UTC)
    cutoff = ref_now - timedelta(days=active_policy.routine_days)
    report = CompactionReport(cutoff_iso=cutoff.isoformat())

    if pg_conn is None:
        return report

    select_sql = (
        "SELECT chunk_id, source_type, content, metadata, created_at "
        "FROM rag_chunks WHERE created_at < $1 ORDER BY created_at ASC LIMIT 2000;"
    )
    rows = await pg_conn.fetch(select_sql, cutoff)
    report.scanned_count = len(rows or [])

    buckets: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows or []:
        entry = {
            "chunk_id": str(row["chunk_id"]),
            "source_type": str(row["source_type"] or ""),
            "content": str(row["content"] or ""),
            "metadata": dict(row["metadata"] or {}),
            "created_at": row["created_at"],
        }
        if is_protected_entry(entry):
            report.preserved_count += 1
            continue
        buckets[_entry_bucket_key(entry)].append(entry)

    active_embedder = embedder or TieredEmbedderBridge()

    for bucket_key, entries in buckets.items():
        source_ids = [e["chunk_id"] for e in entries]
        summary_text = build_compaction_summary(entries)
        if not summary_text:
            continue
        emb = await active_embedder.embed_text_async(summary_text)
        vec_literal = "[" + ",".join(f"{v:.6f}" for v in emb.vector) + "]"
        summary_id = _summary_chunk_id(bucket_key, source_ids)

        upsert_sql = (
            "INSERT INTO rag_chunks "
            "(chunk_id, source_type, source_id, title, content, metadata, embedding, created_at) "
            "VALUES ($1, 'compacted_summary', $2, $3, $4, $5::jsonb, $6::vector(384), NOW()) "
            "ON CONFLICT (chunk_id) DO UPDATE SET "
            "title = EXCLUDED.title, content = EXCLUDED.content, "
            "metadata = EXCLUDED.metadata, embedding = COALESCE(EXCLUDED.embedding, rag_chunks.embedding);"
        )
        delete_sql = "DELETE FROM rag_chunks WHERE chunk_id = ANY($1::text[]);"
        meta_json = json.dumps(
            {
                "bucket": bucket_key,
                "compacted_count": len(source_ids),
                "backend": emb.backend,
                "cutoff": report.cutoff_iso,
            },
            ensure_ascii=False,
        )
        await pg_conn.execute(
            upsert_sql,
            summary_id,
            bucket_key,
            f"Compacted Summary ({bucket_key}, {len(source_ids)} entries)",
            summary_text,
            meta_json,
            vec_literal,
        )
        await pg_conn.execute(delete_sql, source_ids)
        report.compacted_groups += 1
        report.removed_rows += len(source_ids)
        report.summary_chunk_ids.append(summary_id)

    logger.info(
        "pgvector compaction finished: scanned=%d preserved=%d groups=%d removed=%d",
        report.scanned_count,
        report.preserved_count,
        report.compacted_groups,
        report.removed_rows,
    )
    return report


class _SyncPgAsyncAdapter:
    """Wrap a sync DB-API connection (``.cursor()``) with asyncpg ``fetch``/``execute``."""

    def __init__(self, sync_conn: Any) -> None:
        self._conn = sync_conn

    async def fetch(self, sql: str, *args: Any) -> list[dict[str, Any]]:
        pg_sql = re.sub(r"\$(\d+)", "%s", sql)
        with self._conn.cursor() as cur:
            cur.execute(pg_sql, args)
            rows = cur.fetchall() or []
        out: list[dict[str, Any]] = []
        for row in rows:
            if isinstance(row, dict):
                out.append(row)
            else:
                out.append(
                    {
                        "chunk_id": row[0],
                        "source_type": row[1],
                        "content": row[2],
                        "metadata": row[3] if isinstance(row[3], dict) else (json.loads(row[3]) if row[3] else {}),
                        "created_at": row[4],
                    }
                )
        return out

    async def execute(self, sql: str, *args: Any) -> str:
        pg_sql = re.sub(r"\$(\d+)", "%s", sql)
        with self._conn.cursor() as cur:
            cur.execute(pg_sql, args)
        if hasattr(self._conn, "commit"):
            self._conn.commit()
        return "OK"


async def pgvector_compact(
    pg_conn: Any,
    *,
    routine_days: int = 30,
    embedder: TieredEmbedderBridge | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Async compaction helper supporting both asyncpg and sync psycopg connections."""
    days = max(1, int(routine_days))
    if pg_conn is None:
        return {"status": "skipped", "reason": "no_pg_conn", "routine_days": days}
    target_conn = pg_conn if hasattr(pg_conn, "fetch") else _SyncPgAsyncAdapter(pg_conn)
    rep = await compact_routine_logs(
        target_conn,
        policy=RetentionPolicy(routine_days=days),
        embedder=embedder,
        now=now,
    )
    return {
        "status": "completed",
        "cutoff_iso": rep.cutoff_iso,
        "scanned": rep.scanned_count,
        "preserved": rep.preserved_count,
        "removed": rep.removed_rows,
        "groups": rep.compacted_groups,
        "summary_chunk_ids": rep.summary_chunk_ids,
    }


__all__ = [
    "PROTECTED_SOURCE_TYPES",
    "PROTECTED_TAGS",
    "CompactionReport",
    "compact_routine_logs",
    "is_protected_entry",
    "pgvector_compact",
]
