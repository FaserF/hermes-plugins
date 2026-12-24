"""Silent recall formatting and Telegram spam-bubble suppression for pgvector."""

from __future__ import annotations

import html
import os
import sys
from collections.abc import Sequence

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from faserf_ai_core.telegram.html_renderer import render_expandable_block  # noqa: E402

_TRUE_VALUES = {"1", "true", "yes", "on"}


def is_trace_folding_enabled(override: bool | None = None) -> bool:
    """Return whether recalled memory metadata should fold into an expandable blockquote."""
    if override is not None:
        return bool(override)
    return os.getenv("HERMES_TRACE_FOLDING", "").strip().lower() in _TRUE_VALUES


def should_emit_standalone_bubble() -> bool:
    """Always False: kills standalone ``pgvector+graph — recalled # memories`` Telegram spam."""
    return False


def format_recall_context_block(
    pref_lines: Sequence[str] = (),
    ep_lines: Sequence[str] = (),
    graph_lines: Sequence[str] = (),
    chunk_lines: Sequence[str] = (),
) -> tuple[str, int]:
    """Assemble the silent system-prompt memory recall block and total hit count."""
    sections: list[str] = []
    total = 0

    if pref_lines:
        sections.append("Active Semantic Preferences:")
        sections.extend(pref_lines)
        total += len(pref_lines)
    if ep_lines:
        sections.append("Relevant Episodic Lessons:")
        sections.extend(ep_lines)
        total += len(ep_lines)
    if graph_lines:
        sections.append("Knowledge Graph Relations:")
        sections.extend(graph_lines)
        total += len(graph_lines)
    if chunk_lines:
        sections.append("Hybrid Memory Recall:")
        sections.extend(chunk_lines)
        total += len(chunk_lines)

    if not sections:
        return "", 0
    return "[PG19 Hybrid Memory Recall]\n" + "\n".join(sections), total


def format_folded_recall_html(
    count: int,
    items: Sequence[str] = (),
    *,
    trace_folding: bool | None = None,
    max_items: int = 5,
) -> str:
    """Return compact expandable HTML memory trace when folding is on, else ``""``.

    Never emits a standalone Telegram bubble; callers append this inline inside
    the reply only when ``HERMES_TRACE_FOLDING=1`` (or ``trace_folding=True``).
    """
    if count <= 0 or not is_trace_folding_enabled(trace_folding):
        return ""
    noun = "Erinnerung" if count == 1 else "Erinnerungen"
    summary = f"\U0001f9e0 Kontext ({count} {noun})"
    if not items:
        return f"<blockquote expandable>{html.escape(summary)}</blockquote>"
    trimmed = [f"• {str(item).strip()[:160]}" for item in items[:max_items] if str(item).strip()]
    details = "\n".join(trimmed)
    rendered = render_expandable_block(summary, details)
    return rendered


__all__ = [
    "format_folded_recall_html",
    "format_recall_context_block",
    "is_trace_folding_enabled",
    "should_emit_standalone_bubble",
]
