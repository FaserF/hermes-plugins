"""3-tier alert triage and async multi-source context enrichment."""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal

from faserf_ai_core.telegram.bot_api9 import ActionButtonSpec, CopyButtonSpec, build_inline_keyboard
from faserf_ai_core.telegram.html_renderer import render_expandable_block

logger = logging.getLogger("hermes.plugins.telegram_intelligence.context")

TriageTier = Literal["urgent", "normal", "digest"]
ContextProvider = Callable[[], Awaitable[str | dict[str, Any] | None]]

_URGENT_RE = re.compile(
    r"(?i)\b(critical|crit|outage|down|offline|emergency|fire|water leak|rauch|wasserschaden|"
    r"einbruch|alarm|fatal|panic|oom|disk full|unhealthy|crashloop|fehlgeschlagen.*prod)\b"
)
_DIGEST_RE = re.compile(
    r"(?i)\b(digest|summary|zusammenfassung|bericht|report|weekly|daily|routine|"
    r"info|low|hint|tipp|newsletter|selbstverbesserungs[- ]review|changelog)\b"
)

CONTEXT_LABELS: dict[str, str] = {
    "presence": "\U0001f4cd Präsenz",
    "mode": "\U0001f319 Modus",
    "weather_pv": "\u2600\ufe0f Wetter/PV",
    "commute": "\U0001f686 Pendeln (S6)",
    "calendar": "\U0001f4c5 Kalender",
    "finance": "\U0001f4b6 Finanzen",
    "infra_health": "\U0001f433 Docker/Komodo",
    "quotas": "\u26a1 AGY/OmniRoute",
}


def classify_triage_tier(
    text: str,
    *,
    explicit_tier: str | None = None,
    severity: str | None = None,
    category: str | None = None,
) -> TriageTier:
    """Classify a notification into ``urgent``, ``normal``, or ``digest``."""
    raw_tier = (explicit_tier or "").strip().lower()
    if raw_tier in ("urgent", "normal", "digest"):
        return raw_tier  # type: ignore[return-value]

    sev = (severity or "").strip().lower()
    if sev in ("critical", "urgent", "high", "emergency", "fatal"):
        return "urgent"
    if sev in ("low", "info", "digest", "debug"):
        return "digest"

    combined = f"{category or ''} {text or ''}"
    if _URGENT_RE.search(combined):
        return "urgent"
    if _DIGEST_RE.search(combined):
        return "digest"
    return "normal"


def _format_provider_value(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()[:160]
    if isinstance(value, dict):
        parts = [f"{k}: {v}" for k, v in value.items() if v not in (None, "")]
        return ", ".join(parts)[:180]
    return str(value).strip()[:160]


@dataclass(slots=True)
class ContextEnricher:
    """Async multi-source context enricher with per-source timeouts."""

    providers: dict[str, ContextProvider] = field(default_factory=dict)
    source_timeout_s: float = 1.5

    def register_provider(self, source_name: str, provider: ContextProvider) -> None:
        """Register or override an async context provider."""
        self.providers[source_name] = provider

    async def _fetch_one(self, name: str, provider: ContextProvider) -> tuple[str, str]:
        try:
            raw = await asyncio.wait_for(provider(), timeout=self.source_timeout_s)
        except TimeoutError:
            logger.warning("Context provider %s timed out after %.1fs", name, self.source_timeout_s)
            return name, ""
        except Exception as exc:
            logger.warning("Context provider %s failed: %s", name, exc)
            return name, ""
        return name, _format_provider_value(raw)

    async def gather_context(self, sources: list[str] | None = None) -> dict[str, str]:
        """Gather context snapshots concurrently from configured providers."""
        selected = [(k, v) for k, v in self.providers.items() if sources is None or k in sources]
        if not selected:
            return {}
        results = await asyncio.gather(*(self._fetch_one(name, fn) for name, fn in selected))
        return {name: val for name, val in results if val}

    def render_context_block(
        self,
        context_map: dict[str, str],
        *,
        summary: str = "\U0001f4ca Live-Kontext",
    ) -> str:
        """Render gathered context entries into a compact expandable HTML block."""
        lines = [
            f"{CONTEXT_LABELS.get(key, key)}: {val}"
            for key, val in context_map.items()
            if val
        ]
        if not lines:
            return ""
        return render_expandable_block(summary, "\n".join(lines))

    def build_reply_markup(
        self,
        *,
        tier: TriageTier,
        category: str,
        action_rows: list[list[ActionButtonSpec | CopyButtonSpec]] | None = None,
    ) -> dict[str, Any] | None:
        """Attach default 1-tap ``👍 / ⏰ 2h / 🔇 Weniger`` buttons on ``normal`` alerts."""
        rows = list(action_rows or [])
        include_feedback = tier == "normal"
        if not rows and not include_feedback:
            return None
        safe_cat = re.sub(r"[^a-zA-Z0-9_.:-]", "_", (category or "general").lower())[:40]
        return (
            _build_category_feedback_keyboard(rows, safe_cat)
            if include_feedback
            else build_inline_keyboard(rows, include_default_feedback=False, feedback_prefix="fb")
        )


def _build_category_feedback_keyboard(
    rows: list[list[ActionButtonSpec | CopyButtonSpec]],
    category: str,
) -> dict[str, Any]:
    """Attach standard 1-tap feedback buttons carrying the alert category."""
    kb = build_inline_keyboard(rows, include_default_feedback=False)
    inline_rows = list(kb.get("inline_keyboard", [])) if isinstance(kb, dict) else []
    inline_rows.append(
        [
            {"text": "\U0001f44d Hilfreich", "callback_data": f"fb:up:{category}"},
            {"text": "\u23f0 2h Snooze", "callback_data": f"fb:snooze:{category}"},
            {"text": "\U0001f507 Weniger", "callback_data": f"fb:less:{category}"},
        ]
    )
    return {"inline_keyboard": inline_rows}


__all__ = [
    "CONTEXT_LABELS",
    "ContextEnricher",
    "ContextProvider",
    "TriageTier",
    "classify_triage_tier",
]
