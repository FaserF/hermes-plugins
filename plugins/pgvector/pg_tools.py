"""Tool schemas and dispatcher for the Hermes pgvector MemoryProvider."""

from __future__ import annotations

import json
from typing import Any

from .embedder_bridge import _run_coro_sync
from .pg_ops import (
    close_if_unpooled,
    delete_memory,
    fetch_dialectic,
    fetch_profile,
    get_sync_pg_conn,
    query_falkor_entities,
)
from .retention_compactor import pgvector_compact


def _schema(
    name: str, description: str, properties: dict[str, Any] | None = None, required: tuple[str, ...] = ()
) -> dict[str, Any]:
    return {
        "name": name,
        "description": description,
        "parameters": {"type": "object", "properties": properties or {}, "required": list(required)},
    }


def _prop(description: str, type_: str = "string", **extra: Any) -> dict[str, Any]:
    return {"type": type_, "description": description, **extra}


TOOL_SCHEMAS: tuple[dict[str, Any], ...] = (
    _schema(
        "pgvector_search",
        "Hybrid PG19 semantic (HNSW vector(384) ONNX) + lexical (tsvector/trigram RRF) + graph search.",
        {
            "query": _prop("Search query or topic to recall from long-term memory."),
            "source_type": _prop("Optional source_type filter."),
            "top_k": _prop("Max results to return (default: 6, max: 20).", "integer"),
        },
        ("query",),
    ),
    _schema(
        "pgvector_remember",
        "Persist an atomic fact, preference, decision, or rule into PostgreSQL.",
        {
            "content": _prop("Exact fact, preference, or rule to remember permanently."),
            "category": _prop("Domain category."),
            "key": _prop("Optional short snake_case key for deduplication."),
            "confidence": _prop("Confidence score between 0.5 and 1.0.", "number"),
        },
        ("content",),
    ),
    _schema(
        "pgvector_forget",
        "Delete an obsolete memory by key or chunk_id.",
        {"identifier": _prop("Preference key or rag_chunks chunk_id to delete.")},
        ("identifier",),
    ),
    _schema(
        "pgvector_profile",
        "Inspect stored user preferences and recent episodic lessons.",
        {"category": _prop("Optional category filter.")},
    ),
    _schema(
        "pgvector_dialectic",
        "Query dialectic user modeling conclusions.",
        {"category": _prop("Optional category filter."), "peer_id": _prop("Peer identifier.")},
    ),
    _schema(
        "pgvector_compact",
        "Trigger 30-day rolling compression of routine low-priority logs.",
        {"routine_days": _prop("Retention days before compaction (default 30).", "integer")},
    ),
)


async def pgvector_compact_async(
    provider: Any,
    *,
    routine_days: int = 30,
    pg_conn: Any = None,
) -> dict[str, Any]:
    """Async helper for ``pgvector_compact`` usable directly inside event loops."""
    owned_conn = False
    conn = pg_conn
    if conn is None:
        conn = get_sync_pg_conn(provider._pg_conn_factory)
        owned_conn = True
    try:
        return await pgvector_compact(
            conn,
            routine_days=routine_days,
            embedder=getattr(provider, "_embedder", None),
        )
    finally:
        if owned_conn:
            close_if_unpooled(conn)


def run_tool(provider: Any, tool_name: str, args: dict[str, Any]) -> str:
    """Dispatch a Hermes ``pgvector_*`` tool call to live PG19 operations."""
    if tool_name == "pgvector_search":
        q = str(args.get("query") or "").strip()
        if not q:
            return json.dumps({"error": "query is required"})
        block, count, items = provider._run_hybrid_recall(q)
        return json.dumps(
            {
                "query": q,
                "count": count,
                "items": items,
                "context": block,
                "graph_relations": query_falkor_entities(q, limit=4),
            },
            ensure_ascii=False,
        )
    if tool_name == "pgvector_remember":
        content = str(args.get("content") or "").strip()
        if not content:
            return json.dumps({"error": "content is required"})
        return json.dumps(
            provider._upsert(
                content,
                category=str(args.get("category") or "general"),
                key=str(args.get("key") or "").strip() or None,
                confidence=float(args.get("confidence") or 0.95),
                source="tool_pgvector_remember",
            ),
            ensure_ascii=False,
        )
    if tool_name in ("pgvector_forget", "pgvector_profile"):
        conn = get_sync_pg_conn(provider._pg_conn_factory)
        try:
            payload = (
                delete_memory(conn, str(args.get("identifier") or ""))
                if tool_name == "pgvector_forget"
                else fetch_profile(conn, str(args.get("category") or ""))
            )
            return json.dumps(payload, ensure_ascii=False)
        finally:
            close_if_unpooled(conn)
    if tool_name == "pgvector_dialectic":
        return json.dumps(
            fetch_dialectic(str(args.get("peer_id") or provider._user_id), str(args.get("category") or "")),
            ensure_ascii=False,
        )
    if tool_name == "pgvector_compact":
        days = int(args.get("routine_days") or 30)
        result = _run_coro_sync(pgvector_compact_async(provider, routine_days=days))
        return json.dumps(result, ensure_ascii=False)
    return json.dumps({"error": f"Unknown tool: {tool_name}"})


__all__ = ["TOOL_SCHEMAS", "pgvector_compact_async", "run_tool"]
