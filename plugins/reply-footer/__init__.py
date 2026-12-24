"""Real OmniRoute model, latency, and token HTML reply footer plugin for Hermes.

Preserves Oracle's ``post_api_request``, ``transform_llm_output``, and ``on_session_reset``
hook signatures while outputting clean single-line HTML (``<i>⚡ model · latency · tokens</i>``)
compatible with Telegram ``parse_mode="HTML"`` and zero raw Markdown leaks.
"""

from __future__ import annotations

import logging
import os
import sqlite3
import sys
import threading
import time
from datetime import UTC, datetime
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from .formatter import format_reply_footer_html, strip_trailing_footers  # noqa: E402

logger = logging.getLogger("hermes.plugins.reply_footer")

OMNIROUTE_DB = os.getenv("OMNIROUTE_CALL_LOG_DB", "")
FOOTER_PLATFORMS = {"telegram", "teams", "whatsapp", "api_server", "webhook"}

_STATE: dict[str, dict[str, Any]] = {}
_LOCK = threading.Lock()
_STATE_TTL_S = 900.0
_STALE_GAP_RESET_S = 180.0


def _usage_tokens(usage: Any) -> tuple[int, int, int]:
    """Extract (tokens_in, tokens_out, tokens_cached) from an API usage mapping."""
    if not isinstance(usage, dict):
        return 0, 0, 0
    tin = usage.get("prompt_tokens") or usage.get("input_tokens") or 0
    tout = usage.get("completion_tokens") or usage.get("output_tokens") or 0
    cached = 0
    details = usage.get("prompt_tokens_details") or usage.get("input_tokens_details")
    if isinstance(details, dict):
        cached = details.get("cached_tokens") or details.get("cache_read_tokens") or 0
    if not cached:
        cached = usage.get("cache_read_input_tokens") or usage.get("cached_tokens") or 0
    try:
        return int(tin), int(tout), int(cached)
    except (TypeError, ValueError):
        return 0, 0, 0


def _lookup_call_log(model: str, tokens_in: int, started_at: float, db_path: str | None = None) -> dict[str, str] | None:
    """Resolve OmniRoute ``call_logs`` row (combo + real upstream provider/model)."""
    resolved_db = db_path if db_path is not None else os.getenv("OMNIROUTE_CALL_LOG_DB", OMNIROUTE_DB)
    if not resolved_db or not os.path.exists(resolved_db):
        return None
    since = datetime.fromtimestamp(started_at - 5.0, tz=UTC).strftime("%Y-%m-%dT%H:%M:%S")
    query = (
        "SELECT combo_name, provider, model FROM call_logs "
        "WHERE timestamp >= ? AND status = 200 "
        "AND (? = '' OR model = ?) AND (? = 0 OR tokens_in = ?) "
        "ORDER BY timestamp ASC LIMIT 1"
    )
    try:
        conn = sqlite3.connect(f"file:{resolved_db}?mode=ro", uri=True, timeout=2.0)
        try:
            row = conn.execute(query, (since, model, model, tokens_in, tokens_in)).fetchone()
        finally:
            conn.close()
    except sqlite3.Error as exc:
        logger.debug("reply-footer: call_logs lookup failed: %s", exc)
        return None
    if not row:
        return None
    return {"combo": str(row[0] or ""), "provider": str(row[1] or ""), "model": str(row[2] or "")}


def clear_session_state(session_id: str = "", **_: Any) -> None:
    """Clear cached turn metrics for ``session_id``."""
    if not session_id:
        return
    with _LOCK:
        _STATE.pop(session_id, None)


def _on_post_api_request(**kw: Any) -> None:
    """Accumulate per-session OmniRoute request stats across tool-call steps."""
    session_id = str(kw.get("session_id") or "")
    if not session_id:
        return
    response = kw.get("response") or {}
    usage = response.get("usage") if isinstance(response, dict) else None
    tin, tout, tcached = _usage_tokens(usage)
    with _LOCK:
        now = time.time()
        for sid in [s for s, v in _STATE.items() if now - float(v.get("ts", 0.0)) > _STATE_TTL_S]:
            _STATE.pop(sid, None)
        existing = _STATE.get(session_id)
        if existing and (now - float(existing.get("ts", 0.0))) > _STALE_GAP_RESET_S:
            _STATE.pop(session_id, None)
        st = _STATE.setdefault(
            session_id,
            {"tokens": 0, "tokens_in": 0, "tokens_out": 0, "tokens_cached": 0, "duration": 0.0, "calls": []},
        )
        st["ts"] = now
        st["tokens"] += tin + tout
        st["tokens_in"] += tin
        st["tokens_out"] += tout
        st["tokens_cached"] += tcached
        st["duration"] += float(kw.get("api_duration") or 0.0)
        st["calls"].append(
            {
                "requested": str(kw.get("model") or ""),
                "provider": str(kw.get("provider") or ""),
                "response_model": str(kw.get("response_model") or ""),
                "upstream": str((response.get("upstream_provider") if isinstance(response, dict) else "") or ""),
                "tokens_in": tin,
                "tokens_out": tout,
                "started_at": float(kw.get("started_at") or now),
            }
        )


def _resolve_labels(call: dict[str, Any]) -> tuple[str, str]:
    """Return ``(model_label, provider_label)`` for the trailing footer."""
    requested = str(call.get("requested") or "")
    real_model = str(call.get("response_model") or "")
    log = _lookup_call_log(real_model, int(call.get("tokens_in") or 0), float(call.get("started_at") or 0.0))
    if log:
        category = log["combo"] or requested
        real = f"{log['provider']}/{log['model']}" if log["provider"] else log["model"]
        return category, real or real_model
    upstream = str(call.get("upstream") or call.get("provider") or "")
    provider = f"{upstream}/{real_model}" if real_model and real_model != requested else upstream
    return requested, provider


def _on_transform_llm_output(
    response_text: str = "",
    session_id: str = "",
    platform: str = "",
    **_: Any,
) -> str | None:
    """Replace any echoed/duplicate footer with one clean single-line HTML footer."""
    if not response_text or (platform or "").lower() not in FOOTER_PLATFORMS:
        return None
    body = strip_trailing_footers(response_text)
    with _LOCK:
        st = _STATE.pop(session_id, None)
    if not st or not st["calls"]:
        tail_lines = [ln.strip() for ln in response_text[len(body) :].splitlines() if ln.strip()]
        if len(tail_lines) >= 2:
            return f"{body}\n\n{tail_lines[-1]}" if body else tail_lines[-1]
        return None

    try:
        model_label, provider_label = _resolve_labels(st["calls"][-1])
    except Exception:
        logger.exception("reply-footer: label resolution failed")
        return None

    verbose = os.getenv("HERMES_FOOTER_VERBOSE", "").strip().lower() in ("1", "true", "yes")
    footer = format_reply_footer_html(
        model_label,
        provider_label,
        float(st["duration"]),
        int(st["tokens"]),
        tokens_in=int(st.get("tokens_in", 0)),
        tokens_out=int(st.get("tokens_out", 0)),
        tokens_cached=int(st.get("tokens_cached", 0)),
        num_calls=len(st["calls"]),
        verbose=verbose,
    )
    return f"{body}\n\n{footer}" if body else footer


def register(ctx: Any) -> None:
    """Register reply-footer hooks with Hermes PluginManager."""
    ctx.register_hook("post_api_request", _on_post_api_request)
    ctx.register_hook("transform_llm_output", _on_transform_llm_output)
    ctx.register_hook("on_session_reset", clear_session_state)
    logger.info("reply-footer plugin registered (html=true, db_configured=%s)", bool(os.getenv("OMNIROUTE_CALL_LOG_DB", "")))


__all__ = [
    "FOOTER_PLATFORMS",
    "clear_session_state",
    "format_reply_footer_html",
    "register",
    "strip_trailing_footers",
]
