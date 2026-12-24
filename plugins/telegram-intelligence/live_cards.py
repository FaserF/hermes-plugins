"""Semantic coalescing live cards, CI self-healing cards, and Janitor silent pins."""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from typing import Any

from faserf_ai_core.telegram.auto_pins import (
    PinnedDashboardSpec,
    render_pinned_dashboard,
    should_update_pin,
)
from faserf_ai_core.telegram.bot_api9 import CopyButtonSpec, build_inline_keyboard
from faserf_ai_core.telegram.html_renderer import enforce_du_form, render_live_card
from faserf_ai_core.vector.coalescer import CoalesceDecision, SemanticCoalescer
from faserf_ai_core.vector.embedder import TieredOnnxEmbedder

from .topic_ssot import get_topic_meta

logger = logging.getLogger("hermes.plugins.telegram_intelligence.live_cards")

_JANITOR_SPAM_RE = re.compile(
    r"(?i)(selbstverbesserungs[- ]review|skill[- ]patch|auto[- ]?patch review|\U0001f4be\s*selbstverbesserungs)"
)


def is_janitor_review_spam(text: str, category: str | None = None) -> bool:
    """Detect Janitor self-improvement review notifications to suppress as spam."""
    if (category or "").strip().lower() in ("janitor_review", "skill_patch", "self_improvement"):
        return True
    return bool(_JANITOR_SPAM_RE.search(text or ""))


def build_ci_scope_key(owner: str, repo: str) -> str:
    """Return canonical per-repo CI coalescing key ``ci:<owner>/<repo>``."""
    return f"ci:{owner.strip().lower()}/{repo.strip().lower()}"


@dataclass(slots=True)
class CiWebhookEvent:
    """Normalized CI webhook event mapped onto a single self-healing Live-Card."""

    owner: str
    repo: str
    workflow: str
    status: str  # "failed" | "recovered" | "success"
    branch: str = "main"
    commit_sha: str = ""
    run_url: str = ""
    summary: str = ""
    is_qa: bool = False


@dataclass(slots=True)
class PinRecord:
    """In-memory / DB-backed state for a silent pinned Telegram dashboard."""

    topic_slug: str
    message_id: int | None = None
    content_hash: str = ""
    rendered_html: str = ""
    entries: list[str] = field(default_factory=list)


class LiveCardManager:
    """Manages semantic coalescing, per-repo CI live cards, and silent Janitor pins."""

    def __init__(
        self,
        *,
        embedder: TieredOnnxEmbedder | None = None,
        similarity_threshold: float = 0.86,
        window_seconds: int = 21600,
    ) -> None:
        self.embedder = embedder or TieredOnnxEmbedder()
        self.coalescer = SemanticCoalescer(
            self.embedder,
            similarity_threshold=similarity_threshold,
            window_seconds=window_seconds,
        )
        self._ci_cards: dict[str, dict[str, Any]] = {}
        self._pins: dict[str, PinRecord] = {}

    async def evaluate_coalesce(
        self,
        *,
        scope_key: str,
        text: str,
        tag: str | None = None,
        triage_tier: str = "normal",
    ) -> CoalesceDecision:
        """Evaluate whether a notification should silently edit an existing message."""
        return await self.coalescer.evaluate(
            scope_key=scope_key,
            text=text,
            tag=tag,
            triage_tier=triage_tier,
        )

    async def record_sent(
        self,
        *,
        scope_key: str,
        message_id: int,
        text: str,
        tag: str | None = None,
    ) -> None:
        """Record a sent notification vector so future duplicates can coalesce."""
        emb = await self.embedder.embed_text(text)
        self.coalescer.record_sent(
            scope_key=scope_key,
            message_id=message_id,
            text=text,
            vector=emb.vector,
            tag=tag,
        )

    async def build_ci_live_card(self, event: CiWebhookEvent) -> dict[str, Any]:
        """Coalesce CI events per repo into 1 self-healing Live-Card in ``code``/``qa``."""
        scope_key = build_ci_scope_key(event.owner, event.repo)
        topic_slug = "qa" if event.is_qa else "code"
        meta = get_topic_meta(topic_slug)
        norm_status = event.status.strip().lower()
        is_recovered = norm_status in ("recovered", "success", "passed", "green")

        existing = self._ci_cards.get(scope_key)
        count = 1
        target_msg_id: int | None = None
        if existing:
            target_msg_id = existing.get("message_id")
            if is_recovered:
                count = int(existing.get("count", 1))
            else:
                count = int(existing.get("count", 1)) + 1

        status_line = (
            "\u2705 Recovered — Pipeline läuft wieder grün."
            if is_recovered
            else "\u274c Failed — Bitte prüfe den aktuellen Lauf."
        )
        metrics: list[tuple[str, str]] = [
            ("Repo", f"{event.owner}/{event.repo}"),
            ("Branch", event.branch),
            ("Workflow", event.workflow),
        ]
        if event.commit_sha:
            metrics.append(("SHA", event.commit_sha[:8]))
        if event.run_url:
            metrics.append(("Run", event.run_url))

        details = enforce_du_form(event.summary.strip() or f"Letzter Status: {status_line}")
        html_body = render_live_card(
            badge=meta.badge,
            title=f"CI {event.owner}/{event.repo}",
            lead=enforce_du_form(status_line),
            metrics=tuple(metrics),
            expandable_details=details,
            occurrence_count=count,
        )

        copy_buttons: list[CopyButtonSpec] = []
        if event.commit_sha:
            copy_buttons.append(CopyButtonSpec(label="\U0001f4cb SHA kopieren", copy_text=event.commit_sha))
        if event.run_url:
            copy_buttons.append(CopyButtonSpec(label="\U0001f517 Run-URL", copy_text=event.run_url))
        reply_markup = build_inline_keyboard([copy_buttons]) if copy_buttons else None

        self._ci_cards[scope_key] = {
            "message_id": target_msg_id,
            "count": count,
            "status": "recovered" if is_recovered else "failed",
        }
        return {
            "scope_key": scope_key,
            "topic_slug": topic_slug,
            "should_edit": target_msg_id is not None,
            "target_message_id": target_msg_id,
            "occurrence_count": count,
            "html": html_body,
            "reply_markup": reply_markup,
            "reaction": "\u2705" if is_recovered else "\u26a1",
            "status": "recovered" if is_recovered else "failed",
        }

    def bind_ci_message_id(self, owner: str, repo: str, message_id: int) -> None:
        """Bind the Telegram ``message_id`` of a repo's CI live card for future edits."""
        scope_key = build_ci_scope_key(owner, repo)
        entry = self._ci_cards.setdefault(scope_key, {"count": 1, "status": "failed"})
        entry["message_id"] = int(message_id)

    def bind_pin_message_id(self, topic_slug: str, message_id: int) -> None:
        """Bind the Telegram ``message_id`` of a topic's silent pinned dashboard."""
        record = self._pins.setdefault(topic_slug, PinRecord(topic_slug=topic_slug))
        record.message_id = int(message_id)

    async def record_janitor_pin(
        self,
        entry_text: str,
        *,
        pg_conn: Any = None,
        max_entries: int = 8,
    ) -> dict[str, Any]:
        """Suppress Janitor review spam and update the silent ``janitor`` pinned dashboard."""
        record = self._pins.setdefault("janitor", PinRecord(topic_slug="janitor"))
        clean_entry = enforce_du_form((entry_text or "").strip().splitlines()[0][:180])
        if clean_entry and clean_entry not in record.entries:
            record.entries.insert(0, clean_entry)
            del record.entries[max_entries:]

        meta = get_topic_meta("janitor")
        spec = PinnedDashboardSpec(
            badge=meta.badge,
            title="Dashboard",
            summary="Aktuelle Skill-Patches & Selbstverbesserungen (lautlos gesammelt).",
            metrics=(("Einträge", str(len(record.entries))),),
            alerts=list(record.entries),
        )
        rendered = render_pinned_dashboard(spec)
        changed, new_hash = should_update_pin(record.content_hash, rendered)
        if changed:
            record.content_hash = new_hash
            record.rendered_html = rendered
            if pg_conn is not None:
                await pg_conn.execute(
                    "INSERT INTO telegram_auto_pins (topic_slug, message_id, content_hash, rendered_html, updated_at) "
                    "VALUES ($1, $2, $3, $4, NOW()) "
                    "ON CONFLICT (topic_slug) DO UPDATE SET "
                    "content_hash = EXCLUDED.content_hash, rendered_html = EXCLUDED.rendered_html, updated_at = NOW();",
                    "janitor",
                    record.message_id,
                    new_hash,
                    rendered,
                )
        return {
            "topic_slug": "janitor",
            "suppressed": True,
            "changed": changed,
            "content_hash": new_hash,
            "message_id": record.message_id,
            "rendered_html": rendered,
        }


__all__ = [
    "CiWebhookEvent",
    "LiveCardManager",
    "PinRecord",
    "build_ci_scope_key",
    "is_janitor_review_spam",
]
