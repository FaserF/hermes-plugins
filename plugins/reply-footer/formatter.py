"""HTML formatting and trailing-footer stripping helpers for reply-footer."""

from __future__ import annotations

import html
import re

# Matches legacy Markdown or HTML trailing footer lines so stripping is idempotent.
_TRAILING_FOOTER_LINE_RE = re.compile(
    r"^(?:"
    r"(?:<i>)?[_*~\s]*[\u26a1\u26a0]\s*[^\n]+"
    r"|(?:<i>)?[_*~\s]*Modell:\s*[^\n]+"
    r"|(?:<i>)?[_*~\s]*[A-Za-z0-9][A-Za-z0-9._:/-]{2,64}"
    r"(?:\s*[·|]\s*\d+\s*(?:Steps|Calls))?"
    r"\s*[·|]\s*\d+(?:[.,]\d+)?\s*(?:s|ms)(?:</i>|[_*~\s])*"
    r"|[_*~\s]*[A-Za-z0-9][A-Za-z0-9.-]{2,48}_"
    r")$"
)

_MODEL_SLUG_RE = re.compile(
    r"^(?:google|gemini|openai|gpt|claude|anthropic|auto|omniroute|chat|"
    r"coding|reasoning|deepseek|qwen|llama|mistral|grok|vertex|local)[a-z0-9.-]*$",
    re.IGNORECASE,
)


def strip_trailing_footers(text: str) -> str:
    """Iteratively remove all trailing reply-footer lines (idempotent)."""
    lines = (text or "").rstrip().splitlines()
    while lines:
        last = lines[-1].strip()
        if not last:
            lines.pop()
            continue
        if _TRAILING_FOOTER_LINE_RE.match(last):
            has_marker = any(tok in last for tok in ("\u26a1", "\u26a0", "Modell:", "·"))
            if not has_marker:
                slug = re.sub(r"</?i>", "", last).strip("_*~ ")
                if not _MODEL_SLUG_RE.match(slug):
                    break
            lines.pop()
            continue
        break
    return "\n".join(lines).rstrip()


def short_model_name(model_label: str, provider_label: str) -> str:
    """Extract a clean model slug without path prefixes or raw underscores."""
    candidate = provider_label or model_label or "auto"
    if "/" in candidate:
        candidate = candidate.rsplit("/", 1)[-1]
    candidate = candidate.strip().replace("_", "-").strip("-")
    if not candidate or candidate in ("omniroute", "custom"):
        candidate = (model_label or "auto").strip().replace("_", "-").strip("-")
    return candidate or "auto"


def format_duration(duration_s: float) -> str:
    """Format duration cleanly (e.g. ``2.3s`` or ``420ms``)."""
    safe_s = max(0.0, float(duration_s))
    if safe_s >= 1.0:
        return f"{safe_s:.1f}s"
    return f"{int(round(safe_s * 1000))}ms"


def format_tokens(total_tokens: int) -> str:
    """Format token count compactly (e.g. ``1.4k tok`` or ``320 tok``)."""
    safe = max(0, int(total_tokens))
    if safe >= 1000:
        return f"{safe / 1000:.1f}k tok"
    return f"{safe} tok"


def format_reply_footer_html(
    model_label: str,
    provider_label: str,
    duration_s: float,
    tokens_total: int,
    *,
    tokens_in: int = 0,
    tokens_out: int = 0,
    tokens_cached: int = 0,
    num_calls: int = 1,
    verbose: bool = False,
) -> str:
    """Render a single-line Telegram-safe HTML footer with zero raw Markdown."""
    dur_str = html.escape(format_duration(duration_s))
    if verbose:
        safe_model = html.escape((model_label or "auto").strip())
        safe_provider = html.escape((provider_label or model_label or "auto").strip())
        if tokens_in > 0 or tokens_out > 0:
            cache_note = f", {tokens_cached:,} cached" if tokens_cached > 0 else ""
            tok_part = f"{tokens_total:,} tok (In: {tokens_in:,}{cache_note}, Out: {tokens_out:,})"
        else:
            tok_part = f"{tokens_total:,} tok"
        calls_part = f" · {num_calls} Calls" if num_calls > 1 else ""
        return f"<i>\u26a1 {safe_model} ({safe_provider}) · {dur_str} · {html.escape(tok_part)}{calls_part}</i>"

    safe_short = html.escape(short_model_name(model_label, provider_label))
    tok_compact = html.escape(format_tokens(tokens_total))
    calls_part = f" · {num_calls} Steps" if num_calls > 1 else ""
    return f"<i>\u26a1 {safe_short}{calls_part} · {dur_str} · {tok_compact}</i>"
