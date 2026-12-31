"""PG19 hybrid vector + RRF MemoryProvider plugin for Hermes (v2.1).

Combines live PostgreSQL 19 persistence (``pg_backend``) with:
- ``TieredOnnxEmbedder`` (ONNX HTTP -> local -> lexical fallback),
- suppressed standalone ``pgvector+graph`` Telegram spam bubbles (``recall_status() -> None``),
- optional ``<blockquote expandable>`` folded recall metadata when trace folding is on,
- Telegram ``👍 / ⏰ 2h / 🔇 Weniger`` callback & reaction preference learning,
- 30-day rolling compaction preserving decisions, incidents, and corrections permanently.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import sys
import threading
import time
from dataclasses import dataclass
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from .autopilot_feedback import (  # noqa: E402
    enforce_autopilot_vetoes,
    handle_autopilot_callback,
)
from .embedder_bridge import TieredEmbedderBridge  # noqa: E402
from .pg_backend import (  # noqa: E402
    insert_episodic_turn,
    recall_preferences_and_episodes,
    upsert_preference_and_vector,
)
from .pg_ops import (  # noqa: E402
    close_if_unpooled,
    compact_text,
    get_sync_pg_conn,
    insert_delegation_episode,
    is_excluded_turn,
    query_falkor_entities,
    redact_text,
)
from .pg_tools import TOOL_SCHEMAS, pgvector_compact_async, run_tool  # noqa: E402
from .preference_feedback import handle_telegram_callback, handle_telegram_reaction  # noqa: E402
from .recall_formatter import (  # noqa: E402
    format_folded_recall_html,
    format_recall_context_block,
    should_emit_standalone_bubble,
)
from .retention_compactor import CompactionReport, compact_routine_logs, pgvector_compact  # noqa: E402

logger = logging.getLogger("hermes.plugins.pgvector")

try:
    from agent.memory_provider import (  # type: ignore[import-not-found]
        MemoryProvider,
        RecallStatus,
        is_trivial_prompt,
        spawn_context_thread,
    )
except ImportError:

    class MemoryProvider:  # type: ignore[no-redef]
        """Fallback base class when running outside the Hermes runtime."""

    @dataclass(slots=True)
    class RecallStatus:  # type: ignore[no-redef]
        """Fallback recall status container."""

        provider_label: str
        count: int
        glyph: str = "\U0001f9e0"

    def is_trivial_prompt(text: str) -> bool:
        """Lightweight trivial-prompt check for standalone tests."""
        return len((text or "").strip()) < 4

    def spawn_context_thread(target: Any, name: str = "pgvector-worker") -> threading.Thread:
        """Spawn a daemon thread preserving fallback compatibility."""
        return threading.Thread(target=target, name=name, daemon=True)


_FACT_TRIGGER_RE = re.compile(
    r"(?i)\b(merke\s+dir|merk\s+dir|bitte\s+merken|nicht\s+vergessen|ich\s+bevorzuge|"
    r"ich\s+mag|ich\s+m.chte\s+immer|ich\s+will\s+immer|ab\s+jetzt\s+immer|bitte\s+immer|"
    r"bitte\s+nie|niemals|remember\s+that|always\s+use|never\s+use|my\s+preference\s+is|i\s+prefer)\b"
)
_CORRECTION_TRIGGER_RE = re.compile(
    r"(?i)\b(falsch|nein[,\s]+nutze|nicht\s+mehr|ab\s+jetzt|aufh[oö]ren|mach\s+das\s+nie|don't\s+do\s+that)\b"
)


class PgVectorMemoryProvider(MemoryProvider):
    """PG19 hybrid vector + RRF MemoryProvider with real persistence and silent recall."""

    pre_compress_checkpoint_api_version = 1

    def __init__(self, embedder: TieredEmbedderBridge | None = None, pg_conn_factory: Any = None) -> None:
        self._session_id = ""
        self._user_id = "owner"
        self._agent_id = "hermes"
        self._agent_context = "primary"
        self._embedder = embedder or TieredEmbedderBridge()
        self._pg_conn_factory = pg_conn_factory
        self._lock = threading.Lock()
        self._prefetch_cache: dict[str, tuple[str, int, list[str], float]] = {}
        self._last_recall_count = 0
        self._last_recall_items: list[str] = []

    @property
    def name(self) -> str:
        return "pgvector"

    def is_available(self) -> bool:
        return True

    def initialize(self, session_id: str, **kwargs: Any) -> None:
        self._session_id = session_id or ""
        self._user_id = str(kwargs.get("user_id") or "owner")
        self._agent_id = str(kwargs.get("agent_identity") or kwargs.get("agent_id") or "hermes")
        self._agent_context = str(kwargs.get("agent_context") or "primary")

    def system_prompt_block(self) -> str:
        return (
            "# PG19 Hybrid Vector + RRF Memory (`pgvector`)\n"
            "Uses TieredOnnxEmbedder (384-dim HNSW + tsvector/trigram RRF + FalkorDB graph). "
            "Recall is injected silently without standalone Telegram status bubbles."
        )

    def _safe_embed(self, text: str) -> list[float] | None:
        try:
            return self._embedder.embed_text(text)
        except Exception as exc:
            logger.debug("pgvector embed failed: %s", exc)
            return None

    def _run_hybrid_recall(self, query: str) -> tuple[str, int, list[str]]:
        if not query or is_trivial_prompt(query):
            return "", 0, []
        clean_q = redact_text(query.strip()[:1000])
        conn = get_sync_pg_conn(self._pg_conn_factory)
        pref_lines: list[str] = []
        ep_lines: list[str] = []
        chunk_lines: list[str] = []
        items: list[str] = []
        try:
            if conn is not None and hasattr(conn, "cursor"):
                pref_lines, ep_lines = recall_preferences_and_episodes(conn, clean_q)
            elif conn is not None and hasattr(conn, "fetch"):
                hits = asyncio.run(self._embedder.hybrid_search(conn, clean_q, limit=5))
                chunk_lines = [f"- {compact_text(h.content, 220)}" for h in hits]
                items.extend(compact_text(h.content, 120) for h in hits)
        except Exception as exc:
            logger.warning("pgvector recall skipped: %s", exc)
        finally:
            close_if_unpooled(conn)

        graph_lines = [f"- {g}" for g in query_falkor_entities(clean_q, limit=2)]
        if not chunk_lines:
            try:
                import rag_pgvector  # type: ignore[import-not-found]

                q_vec = self._safe_embed(clean_q)
                raw_hits = rag_pgvector.pg_hybrid_search(clean_q, q_vec, limit=3, rerank=True) or []
                for hit in raw_hits:
                    if float(hit.get("relevance") or 0.0) < 0.032:
                        continue
                    snippet = f"- [{hit.get('source_type', 'chunk')}] {compact_text(hit.get('title', ''), 80)}: {compact_text(hit.get('content', ''), 240)}"
                    chunk_lines.append(snippet)
                    items.append(compact_text(hit.get("content", ""), 120))
            except ImportError:
                logger.debug("rag_pgvector bridge absent; skipping cursor vector search")
            except Exception as exc:
                logger.debug("rag_pgvector hybrid search skipped: %s", exc)

        items = items or [line.lstrip("- ") for line in (*pref_lines, *ep_lines, *graph_lines)]
        block, count = format_recall_context_block(
            pref_lines=pref_lines, ep_lines=ep_lines, graph_lines=graph_lines, chunk_lines=chunk_lines
        )
        return block, count, items

    def queue_prefetch(self, query: str, *, session_id: str = "") -> None:
        if not query or is_trivial_prompt(query):
            return
        sid = session_id or self._session_id or "default"

        def _bg() -> None:
            block, count, items = self._run_hybrid_recall(query)
            if block:
                with self._lock:
                    self._prefetch_cache[sid] = (block, count, items, time.monotonic())

        spawn_context_thread(_bg, name="pgvector-prefetch").start()

    def prefetch(self, query: str, *, session_id: str = "") -> str:
        sid = session_id or self._session_id or "default"
        with self._lock:
            cached = self._prefetch_cache.pop(sid, None)
        if cached and (time.monotonic() - cached[3]) < 120.0:
            self._last_recall_count, self._last_recall_items = cached[1], cached[2]
            return cached[0]
        block, count, items = self._run_hybrid_recall(query)
        self._last_recall_count, self._last_recall_items = count, items
        return block

    def recall_status(self) -> RecallStatus | None:
        """Always return None to suppress standalone Telegram recall spam bubbles."""
        if should_emit_standalone_bubble():
            return None
        self._last_recall_count = 0
        return None

    def get_folded_recall_html(self, *, trace_folding: bool | None = None) -> str:
        """Return expandable HTML trace block when trace folding is on, else ``""``."""
        count, items = self._last_recall_count, list(self._last_recall_items)
        self._last_recall_count, self._last_recall_items = 0, []
        return format_folded_recall_html(count, items, trace_folding=trace_folding)

    def _upsert(
        self,
        content: str,
        category: str = "general",
        key: str | None = None,
        confidence: float = 0.95,
        source: str = "hermes_turn",
    ) -> dict[str, Any]:
        conn = get_sync_pg_conn(self._pg_conn_factory)
        try:
            return upsert_preference_and_vector(
                conn,
                self._safe_embed,
                content=content,
                category=category,
                key=key,
                confidence=confidence,
                source=source,
            )
        finally:
            close_if_unpooled(conn)

    def sync_turn(
        self,
        user_content: str,
        assistant_content: str,
        *,
        session_id: str = "",
        messages: list[dict[str, Any]] | None = None,
        turn_author: dict[str, Any] | None = None,
    ) -> None:
        u_clean = redact_text((user_content or "").strip())
        a_clean = redact_text((assistant_content or "").strip())
        if is_trivial_prompt(u_clean) or is_excluded_turn(u_clean):
            return
        sid = session_id or self._session_id or "default"
        if (_FACT_TRIGGER_RE.search(u_clean) or _CORRECTION_TRIGGER_RE.search(u_clean)) and 10 <= len(u_clean) <= 1200:
            is_corr = bool(_CORRECTION_TRIGGER_RE.search(u_clean))
            self._upsert(
                u_clean,
                category="user_correction" if is_corr else "general",
                confidence=0.97 if is_corr else 0.94,
                source=f"auto_turn:{self._agent_id}:{sid}",
            )
        if len(u_clean) >= 15 and len(a_clean) >= 25:
            conn = get_sync_pg_conn(self._pg_conn_factory)
            try:
                insert_episodic_turn(
                    conn,
                    self._safe_embed,
                    agent_id=self._agent_id,
                    session_id=sid,
                    agent_context=self._agent_context,
                    user_text=u_clean,
                    assistant_text=a_clean,
                )
            finally:
                close_if_unpooled(conn)

    def on_memory_write(self, action: str, target: str, content: str) -> None:
        if action in ("add", "replace", "update") and content and content.strip():
            self._upsert(
                content,
                category="user_profile" if target == "user" else "core_memory",
                confidence=0.98,
                source=f"builtin_{target}",
            )

    def on_delegation(self, task: str, result: str, *, child_session_id: str = "", **kwargs: Any) -> None:
        conn = get_sync_pg_conn(self._pg_conn_factory)
        try:
            insert_delegation_episode(conn, child_session_id=child_session_id, task=task, result=result)
        finally:
            close_if_unpooled(conn)

    def on_pre_compress(self, messages: list[dict[str, Any]]) -> str:
        extracted: list[str] = []
        for msg in (messages or [])[-12:]:
            if msg.get("role") == "user":
                txt = str(msg.get("content") or "").strip()
                if not is_excluded_turn(txt) and _FACT_TRIGGER_RE.search(txt) and 10 <= len(txt) <= 800:
                    self._upsert(txt, category="general", confidence=0.95, source="pre_compress")
                    extracted.append(compact_text(txt, 180))
        return "Persisted durable facts to pgvector: " + "; ".join(extracted) if extracted else ""

    def get_tool_schemas(self) -> list[dict[str, Any]]:
        return list(TOOL_SCHEMAS)

    def handle_tool_call(self, tool_name: str, args: dict[str, Any], **kwargs: Any) -> str:
        try:
            return run_tool(self, tool_name, args)
        except Exception as exc:
            logger.warning("pgvector tool %s failed: %s", tool_name, exc)
            return json.dumps({"error": str(exc)})


def register(ctx: Any) -> None:
    """Register PgVectorMemoryProvider and Telegram feedback hooks with Hermes PluginManager."""
    ctx.register_memory_provider(PgVectorMemoryProvider())
    if hasattr(ctx, "register_hook"):
        valid_hooks: Any = None
        try:
            from hermes_cli.plugins import VALID_HOOKS as valid_hooks
        except ImportError:
            valid_hooks = getattr(ctx, "supported_hooks", None)
        for hook_name, handler in (
            ("telegram_callback_query", handle_telegram_callback),
            ("telegram_message_reaction", handle_telegram_reaction),
        ):
            if valid_hooks is None or hook_name in valid_hooks:
                ctx.register_hook(hook_name, handler)
    logger.info("pgvector plugin v2.1 registered (standalone_bubble=disabled)")


__all__ = [
    "CompactionReport",
    "PgVectorMemoryProvider",
    "TieredEmbedderBridge",
    "compact_routine_logs",
    "enforce_autopilot_vetoes",
    "format_folded_recall_html",
    "handle_autopilot_callback",
    "handle_telegram_callback",
    "handle_telegram_reaction",
    "pgvector_compact",
    "pgvector_compact_async",
    "register",
]
