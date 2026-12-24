"""Shared PG19 helpers, FalkorDB queries, and CRUD operations for pgvector."""

from __future__ import annotations

import contextlib
import logging
import os
import re
import sys
import time
from collections.abc import Callable
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

logger = logging.getLogger("hermes.plugins.pgvector.ops")

EXCLUDED_TURN_PREFIXES = (
    "[SYSTEM",
    "[CONTEXT COMPACTION",
    "[NON-INTERACTIVE CRON",
)


def compact_text(text: str, max_len: int = 340) -> str:
    """Normalize whitespace and clamp text to ``max_len`` characters."""
    return re.sub(r"\s+", " ", str(text or "")).strip()[:max_len]


def is_excluded_turn(text: str) -> bool:
    """Return True for internal system, compaction, or cron messages."""
    clean = (text or "").lstrip()
    return not clean or clean.startswith(EXCLUDED_TURN_PREFIXES)


def redact_text(text: str) -> str:
    """Redact secrets via ``rag_pgvector.redact_secrets`` when available."""
    try:
        import rag_pgvector  # type: ignore[import-not-found]

        return str(rag_pgvector.redact_secrets(text))
    except ImportError:
        return text
    except Exception as exc:
        logger.debug("redact_secrets failed, keeping original text: %s", exc)
        return text


def get_sync_pg_conn(conn_factory: Callable[[], Any] | None = None) -> Any:
    """Return a sync PG connection from ``conn_factory`` or ``rag_pgvector``."""
    if conn_factory is not None:
        return conn_factory()
    try:
        import rag_pgvector  # type: ignore[import-not-found]

        return rag_pgvector.get_pg_connection()
    except ImportError:
        return None
    except Exception as exc:
        logger.debug("rag_pgvector.get_pg_connection unavailable: %s", exc)
        return None


def close_if_unpooled(conn: Any) -> None:
    """Close ``conn`` only when it does not look like a shared/pooled connection."""
    if conn is None or getattr(conn, "_lock", None):
        return
    if hasattr(conn, "close"):
        with contextlib.suppress(Exception):
            conn.close()


def query_falkor_entities(query: str, limit: int = 4) -> list[str]:
    """Query FalkorDB temporal knowledge graph for 1-hop entity relations."""
    try:
        import graph_memory  # type: ignore[import-not-found]
    except ImportError:
        return []
    tokens = [
        t for t in re.findall(r"[A-Za-z0-9\u00e4\u00f6\u00fc\u00c4\u00d6\u00dc\u00df_-]{3,}", query) if len(t) >= 3
    ][:4]
    if not tokens:
        return []
    try:
        cond = " OR ".join(
            f"toLower(n.name) CONTAINS '{t.lower()}' OR toLower(coalesce(n.summary, n.rule, '')) CONTAINS '{t.lower()}'"
            for t in tokens
        )
        cypher = (
            f"MATCH (n) WHERE ({cond}) AND n.valid_to IS NULL "
            "OPTIONAL MATCH (n)-[r]->(m) "
            "RETURN labels(n)[0] AS lbl, n.name AS name, "
            "coalesce(n.summary, n.rule, n.host, n.domain, '') AS info, "
            f"type(r) AS rel, m.name AS target LIMIT {max(1, int(limit))}"
        )
        rows = graph_memory.query_knowledge_graph(cypher) or []
    except Exception as exc:
        logger.debug("FalkorDB query skipped: %s", exc)
        return []
    out: list[str] = []
    for row in rows:
        lbl, name, info = row.get("lbl") or "Entity", row.get("name") or "", row.get("info") or ""
        rel, target = row.get("rel"), row.get("target")
        if rel and target:
            out.append(compact_text(f"[{lbl}] {name} -[{rel}]-> {target}" + (f" ({info})" if info else ""), 260))
        elif name:
            out.append(compact_text(f"[{lbl}] {name}" + (f": {info}" if info else ""), 260))
    return out


def insert_delegation_episode(conn: Any, *, child_session_id: str, task: str, result: str) -> bool:
    """Persist a subagent delegation outcome into ``episodic_logs``."""
    if conn is None or not hasattr(conn, "cursor") or not task or not result:
        return False
    t_clean = compact_text(redact_text(task), 280)
    r_clean = compact_text(redact_text(result), 420)
    try:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO episodic_logs (task_id, approach, outcome, human_feedback, lessons_learned, timestamp) "
                "VALUES (%s, %s, %s, %s, %s, %s);",
                (
                    child_session_id or "delegation",
                    t_clean,
                    r_clean,
                    "subagent_completed",
                    f"Delegated: {t_clean}",
                    time.time(),
                ),
            )
        conn.commit()
        return True
    except Exception as exc:
        logger.debug("on_delegation log error: %s", exc)
        return False


def delete_memory(conn: Any, identifier: str) -> dict[str, Any]:
    """Delete a memory entry by key, chunk_id, or source_id from PG19 and FalkorDB."""
    ident = (identifier or "").strip()
    if not ident:
        return {"error": "identifier is required"}
    if conn is None or not hasattr(conn, "cursor"):
        return {"error": "PostgreSQL unavailable"}
    deleted = 0
    try:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM semantic_preferences WHERE key = %s;", (ident,))
            deleted += int(cur.rowcount or 0)
            cur.execute("DELETE FROM rag_chunks WHERE chunk_id = %s OR source_id = %s;", (ident, ident))
            deleted += int(cur.rowcount or 0)
        conn.commit()
    except Exception as exc:
        logger.warning("pgvector_forget failed: %s", exc)
        return {"error": str(exc)}
    with contextlib.suppress(ImportError, Exception):
        import graph_memory  # type: ignore[import-not-found]

        graph_memory.delete_entity(ident)
    return {"status": "deleted", "identifier": ident, "rows_removed": deleted}


def fetch_profile(conn: Any, category: str = "") -> dict[str, Any]:
    """Read structured user preferences and recent episodic lessons from PG19."""
    if conn is None or not hasattr(conn, "cursor"):
        return {"error": "PostgreSQL unavailable"}
    cat_filter = (category or "").strip()
    try:
        with conn.cursor() as cur:
            if cat_filter:
                cur.execute(
                    "SELECT category, key, value, confidence FROM semantic_preferences "
                    "WHERE category = %s ORDER BY confidence DESC, updated_at DESC LIMIT 25;",
                    (cat_filter,),
                )
            else:
                cur.execute(
                    "SELECT category, key, value, confidence FROM semantic_preferences "
                    "ORDER BY confidence DESC, updated_at DESC LIMIT 25;"
                )
            prefs = [{"category": r[0], "key": r[1], "value": r[2], "confidence": r[3]} for r in cur.fetchall() or []]
            cur.execute(
                "SELECT task_id, approach, outcome, timestamp FROM episodic_logs ORDER BY timestamp DESC LIMIT 10;"
            )
            episodes = [
                {"task_id": r[0], "approach": r[1], "outcome": r[2], "timestamp": r[3]} for r in cur.fetchall() or []
            ]
        return {"preferences": prefs, "recent_episodes": episodes}
    except Exception as exc:
        logger.warning("pgvector_profile failed: %s", exc)
        return {"error": str(exc)}


def fetch_dialectic(peer_id: str = "owner", category: str = "") -> dict[str, Any]:
    """Query optional Honcho-style ``DialecticMemoryEngine`` conclusions."""
    try:
        from app.hmas.memory.dialectic import DialecticMemoryEngine  # type: ignore[import-not-found]

        engine = DialecticMemoryEngine()
        conclusions = engine.query_conclusions(peer_id=peer_id, category=category or None, limit=12)
        return {"peer_id": peer_id, "conclusions": conclusions}
    except Exception as exc:
        return {"peer_id": peer_id, "conclusions": [], "error": str(exc)}


__all__ = [
    "EXCLUDED_TURN_PREFIXES",
    "close_if_unpooled",
    "compact_text",
    "delete_memory",
    "fetch_dialectic",
    "fetch_profile",
    "get_sync_pg_conn",
    "insert_delegation_episode",
    "is_excluded_turn",
    "query_falkor_entities",
    "redact_text",
]
