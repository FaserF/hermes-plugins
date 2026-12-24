"""PostgreSQL 19 hybrid recall, preference upsert, and episodic turn persistence."""

from __future__ import annotations

import contextlib
import hashlib
import json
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

from .pg_ops import (  # noqa: E402
    EXCLUDED_TURN_PREFIXES,
    close_if_unpooled,
    compact_text,
    delete_memory,
    fetch_dialectic,
    fetch_profile,
    get_sync_pg_conn,
    insert_delegation_episode,
    is_excluded_turn,
    query_falkor_entities,
    redact_text,
)

logger = logging.getLogger("hermes.plugins.pgvector.backend")

HIGH_SIGNAL_OUTCOME_RE = re.compile(
    r"(?i)\b(fixed|resolved|deployed|created|updated|configured|verified|"
    r"implemented|behoben|eingerichtet|aktiviert|gefixt|aktualisiert|"
    r"umgesetzt|pr\s*#\d+)\b"
)


def recall_preferences_and_episodes(conn: Any, query: str) -> tuple[list[str], list[str]]:
    """Fetch bi-temporally valid semantic preferences and matching episodic logs."""
    if conn is None or not hasattr(conn, "cursor"):
        return [], []
    pref_lines: list[str] = []
    ep_lines: list[str] = []
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT category, key, value, confidence FROM semantic_preferences "
                "WHERE confidence >= 0.7 AND (valid_until IS NULL OR valid_until > NOW()) "
                "AND (key || ' ' || value || ' ' || category) ILIKE %(like_q)s "
                "ORDER BY confidence DESC, updated_at DESC LIMIT 2;",
                {"like_q": f"%{query[:40]}%"},
            )
            for cat, key, val, _conf in cur.fetchall() or []:
                pref_lines.append(f"- {compact_text(f'[{cat}/{key}] {val}', 220)}")

            cur.execute(
                "SELECT approach, outcome, lessons_learned FROM episodic_logs "
                "WHERE to_tsvector('simple', coalesce(approach, '') || ' ' || "
                "coalesce(outcome, '') || ' ' || coalesce(lessons_learned, '')) "
                "@@ plainto_tsquery('simple', %(q)s) "
                "ORDER BY timestamp DESC LIMIT 2;",
                {"q": query},
            )
            for approach, outcome, lesson in cur.fetchall() or []:
                ep_lines.append(f"- {compact_text(f'{approach} -> {outcome} ({lesson})', 280)}")
    except Exception as exc:
        logger.debug("pgvector preference/episode recall skipped: %s", exc)
    return pref_lines, ep_lines


def upsert_preference_and_vector(
    conn: Any,
    embed_fn: Callable[[str], list[float] | None],
    *,
    content: str,
    category: str = "general",
    key: str | None = None,
    confidence: float = 0.95,
    source: str = "hermes_turn",
) -> dict[str, Any]:
    """Upsert a user preference/fact into ``semantic_preferences`` and ``rag_chunks``."""
    clean_val = redact_text((content or "").strip())
    if not clean_val:
        return {"error": "empty content"}

    vec = embed_fn(clean_val)
    norm_key = key or f"fact_{hashlib.sha256(clean_val.lower().encode('utf-8')).hexdigest()[:12]}"

    if not key and vec and conn is not None and hasattr(conn, "cursor"):
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT source_id, 1 - (embedding <=> %s::vector) AS sim FROM rag_chunks "
                    "WHERE source_type = 'user_fact' AND embedding IS NOT NULL "
                    "ORDER BY embedding <=> %s::vector ASC LIMIT 1;",
                    (vec, vec),
                )
                row = cur.fetchone()
                if row and row[0] and float(row[1] or 0.0) >= 0.88:
                    norm_key = str(row[0])
        except Exception as exc:
            logger.debug("semantic dedup check skipped: %s", exc)

    chunk_id = f"pref_{norm_key}"
    stored_via_bridge = False
    try:
        import rag_pgvector  # type: ignore[import-not-found]

        res = rag_pgvector.pg_upsert_preference(category, norm_key, clean_val, source=source, confidence=confidence)
        if isinstance(res, dict) and "error" in res:
            return res
        rag_pgvector.pg_upsert_chunk(
            chunk_id=chunk_id,
            source_type="user_fact",
            source_id=norm_key,
            title=f"User Preference / Fact ({category}: {norm_key})",
            content=clean_val,
            metadata={"category": category, "key": norm_key, "confidence": confidence, "source": source},
            embedding=vec,
        )
        stored_via_bridge = True
    except ImportError:
        stored_via_bridge = False
    except Exception as exc:
        logger.debug("rag_pgvector bridge upsert failed, trying direct cursor: %s", exc)

    if not stored_via_bridge:
        if conn is None or not hasattr(conn, "cursor"):
            return {"error": "PostgreSQL unavailable"}
        vec_literal = "[" + ",".join(f"{v:.6f}" for v in vec) + "]" if vec else None
        meta_json = json.dumps(
            {"category": category, "key": norm_key, "source": source},
            ensure_ascii=False,
        )
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "INSERT INTO semantic_preferences (category, key, value, source, confidence, valid_until, updated_at) "
                    "VALUES (%s, %s, %s, %s, %s, NULL, NOW()) "
                    "ON CONFLICT (category, key) DO UPDATE SET "
                    "value = EXCLUDED.value, source = EXCLUDED.source, "
                    "confidence = GREATEST(semantic_preferences.confidence, EXCLUDED.confidence), "
                    "valid_until = NULL, updated_at = NOW();",
                    (category, norm_key, clean_val, source, float(confidence)),
                )
                cur.execute(
                    "INSERT INTO rag_chunks (chunk_id, source_type, source_id, title, content, metadata, embedding, created_at) "
                    "VALUES (%s, 'user_fact', %s, %s, %s, %s::jsonb, %s::vector(384), NOW()) "
                    "ON CONFLICT (chunk_id) DO UPDATE SET "
                    "source_type = EXCLUDED.source_type, source_id = EXCLUDED.source_id, "
                    "title = EXCLUDED.title, content = EXCLUDED.content, metadata = EXCLUDED.metadata, "
                    "embedding = COALESCE(EXCLUDED.embedding, rag_chunks.embedding);",
                    (
                        chunk_id,
                        norm_key,
                        f"User Preference / Fact ({category}: {norm_key})",
                        clean_val,
                        meta_json,
                        vec_literal,
                    ),
                )
            conn.commit()
        except Exception as exc:
            logger.warning("pgvector upsert failed: %s", exc)
            return {"error": str(exc)}

    with contextlib.suppress(ImportError, Exception):
        import graph_memory  # type: ignore[import-not-found]

        lbl = "Preference" if category != "general" or "prefer" in clean_val.lower() else "Fact"
        graph_memory.upsert_entity(lbl, norm_key, {"summary": clean_val[:260], "category": category, "source": source})

    return {"status": "stored", "key": norm_key, "chunk_id": chunk_id, "category": category}


def insert_episodic_turn(
    conn: Any,
    embed_fn: Callable[[str], list[float] | None],
    *,
    agent_id: str,
    session_id: str,
    agent_context: str,
    user_text: str,
    assistant_text: str,
) -> bool:
    """Persist a high-signal turn into ``episodic_logs``, ``user_preference_weights``, and ``rag_chunks``."""
    approach = compact_text(user_text, 300)
    outcome = compact_text(assistant_text, 450)
    if not (HIGH_SIGNAL_OUTCOME_RE.search(assistant_text) or len(user_text) >= 40):
        return False
    if conn is not None and hasattr(conn, "cursor"):
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "INSERT INTO episodic_logs (task_id, approach, outcome, human_feedback, lessons_learned, timestamp) "
                    "VALUES (%s, %s, %s, %s, %s, %s);",
                    (
                        f"{agent_id}:{session_id}",
                        approach,
                        outcome,
                        "implicit_accept",
                        compact_text(f"[{agent_id}] Q: {approach} | A: {outcome}", 400),
                        time.time(),
                    ),
                )
                cur.execute(
                    "INSERT INTO user_preference_weights (category, accepted_count, rejected_count, weight, recommended_tier, updated_at) "
                    "VALUES (%s, 1, 0, 0.95, 'tier_b', NOW()) "
                    "ON CONFLICT (category) DO UPDATE SET "
                    "accepted_count = user_preference_weights.accepted_count + 1, "
                    "weight = LEAST(1.0, user_preference_weights.weight + 0.02), "
                    "updated_at = NOW();",
                    (agent_id,),
                )
            conn.commit()
        except Exception as exc:
            logger.debug("episodic_logs insert skipped: %s", exc)
    combined = f"Profile: {agent_id}\nUser: {approach}\nHermes: {outcome}"
    cid = f"ep_{hashlib.sha256(f'{session_id}:{approach[:120]}'.encode()).hexdigest()[:16]}"
    try:
        import rag_pgvector  # type: ignore[import-not-found]

        rag_pgvector.pg_upsert_chunk(
            chunk_id=cid,
            source_type="episodic_chat",
            source_id=session_id,
            title=f"Episode ({agent_id}): {approach[:70]}",
            content=combined,
            metadata={"session_id": session_id, "agent": agent_id, "context": agent_context},
            embedding=embed_fn(combined),
        )
        rag_pgvector.pg_extract_and_store_kg_triples(f"{user_text}. {assistant_text}", source_id=cid)
    except ImportError:
        logger.debug("rag_pgvector bridge not present; episodic chunk deferred")
    except Exception as exc:
        logger.debug("episodic rag_chunks upsert skipped: %s", exc)
    return True


__all__ = [
    "EXCLUDED_TURN_PREFIXES",
    "HIGH_SIGNAL_OUTCOME_RE",
    "close_if_unpooled",
    "compact_text",
    "delete_memory",
    "fetch_dialectic",
    "fetch_profile",
    "get_sync_pg_conn",
    "insert_delegation_episode",
    "insert_episodic_turn",
    "is_excluded_turn",
    "query_falkor_entities",
    "recall_preferences_and_episodes",
    "redact_text",
    "upsert_preference_and_vector",
]
