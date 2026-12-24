"""Bot API 9.x notification pipeline with semantic coalescing and context enrichment."""

from __future__ import annotations

import logging
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from faserf_ai_core.telegram.bot_api9 import (
    MESSAGE_EFFECTS,
    ActionButtonSpec,
    CopyButtonSpec,
    build_reaction_payload,
)
from faserf_ai_core.telegram.html_renderer import (
    enforce_du_form,
    markdown_to_telegram_html,
    render_live_card,
)

from .context_enricher import ContextEnricher, classify_triage_tier
from .live_cards import CiWebhookEvent, LiveCardManager, is_janitor_review_spam
from .topic_ssot import get_topic_meta, resolve_topic_slug, resolve_topic_thread_id

logger = logging.getLogger("hermes.plugins.telegram_intelligence.ha_notify")

TelegramCaller = Callable[[str, dict[str, Any]], Awaitable[dict[str, Any]]]


@dataclass(slots=True)
class NotificationRequest:
    """Normalized notification payload from Home Assistant, webhooks, or scripts."""

    message: str
    title: str = ""
    topic: str | None = None
    category: str = "general"
    severity: str | None = None
    triage_tier: str | None = None
    tag: str | None = None
    replace_tag: str | None = None
    chat_id: str | int | None = None
    copy_buttons: list[CopyButtonSpec] = field(default_factory=list)
    action_buttons: list[ActionButtonSpec] = field(default_factory=list)
    milestone: bool = False
    enrich_sources: list[str] | None = None


def _pick_message_effect(tier: str, milestone: bool) -> str | None:
    if milestone:
        return MESSAGE_EFFECTS.get("party")
    if tier == "urgent":
        return MESSAGE_EFFECTS.get("fire")
    return None


def _pick_reaction(tier: str, milestone: bool) -> str:
    if milestone:
        return "\u2705"
    if tier == "urgent":
        return "\u26a1"
    return "\U0001f440"


def _default_chat_id(explicit: str | int | None) -> str:
    import os

    if explicit not in (None, ""):
        return str(explicit)
    return os.getenv("TELEGRAM_HOME_CHANNEL", "")


class NotificationPipeline:
    """Pre-send coalescing, Du-Form HTML, Bot API 9.x, and Janitor auto-pin pipeline."""

    def __init__(
        self,
        *,
        tg_call: TelegramCaller | None = None,
        live_cards: LiveCardManager | None = None,
        enricher: ContextEnricher | None = None,
        pg_conn: Any = None,
    ) -> None:
        self.tg_call = tg_call
        self.live_cards = live_cards or LiveCardManager()
        self.enricher = enricher or ContextEnricher()
        self.pg_conn = pg_conn

    async def send_notification(self, req: NotificationRequest) -> dict[str, Any]:
        """Process and dispatch (or coalesce/pin) a notification."""
        raw_text = f"{req.title}\n{req.message}".strip()
        if is_janitor_review_spam(raw_text, req.category):
            pin_res = await self.live_cards.record_janitor_pin(
                req.title or req.message,
                pg_conn=self.pg_conn,
            )
            if pin_res["changed"] and self.tg_call is not None:
                chat_id = _default_chat_id(req.chat_id)
                thread_id = resolve_topic_thread_id("janitor")
                payload: dict[str, Any] = {
                    "chat_id": chat_id,
                    "text": pin_res["rendered_html"],
                    "parse_mode": "HTML",
                    "disable_notification": True,
                }
                if thread_id:
                    payload["message_thread_id"] = thread_id
                if pin_res.get("message_id"):
                    payload["message_id"] = pin_res["message_id"]
                    await self.tg_call("editMessageText", payload)
                else:
                    sent = await self.tg_call("sendMessage", payload)
                    msg_id = (sent.get("result") or {}).get("message_id")
                    if msg_id:
                        self.live_cards.bind_pin_message_id("janitor", int(msg_id))
                        await self.tg_call("pinChatMessage", {"chat_id": chat_id, "message_id": msg_id, "disable_notification": True})
            return {"status": "pinned_to_janitor", **pin_res}

        topic_slug = resolve_topic_slug(raw_text, explicit_topic=req.topic)
        meta = get_topic_meta(topic_slug)
        tier = classify_triage_tier(raw_text, explicit_tier=req.triage_tier, severity=req.severity, category=req.category)
        effective_tag = req.replace_tag or req.tag
        scope_key = f"{topic_slug}:{effective_tag}" if effective_tag else f"topic:{topic_slug}"

        normalized_body = markdown_to_telegram_html(enforce_du_form(req.message))
        normalized_title = enforce_du_form(req.title or meta.title)

        decision = await self.live_cards.coalescer.evaluate(
            scope_key=scope_key,
            text=raw_text,
            tag=req.tag,
            replace_tag=req.replace_tag,
            triage_tier=tier,
        )

        context_map = await self.enricher.gather_context(req.enrich_sources)
        context_html = self.enricher.render_context_block(context_map)
        details_parts = [p for p in (decision.delta_html if decision.should_edit else "", context_html) if p]
        expandable_details = "\n".join(details_parts) if details_parts else None

        card_html = render_live_card(
            badge=meta.badge,
            title=normalized_title,
            lead=re.sub(r"<[^>]+>", "", normalized_body)[:300],
            expandable_details=expandable_details,
            occurrence_count=decision.occurrence_count if decision.should_edit else 1,
        )

        button_rows: list[list[ActionButtonSpec | CopyButtonSpec]] = []
        if req.copy_buttons:
            button_rows.append(list(req.copy_buttons))
        if req.action_buttons:
            button_rows.append(list(req.action_buttons))
        reply_markup = self.enricher.build_reply_markup(
            tier=tier,
            category=req.category or topic_slug,
            action_rows=button_rows,
        )

        chat_id = _default_chat_id(req.chat_id)
        thread_id = resolve_topic_thread_id(topic_slug)
        effect_id = _pick_message_effect(tier, req.milestone)
        reaction_emoji = _pick_reaction(tier, req.milestone)

        if decision.should_edit and decision.target_message_id:
            edit_payload: dict[str, Any] = {
                "chat_id": chat_id,
                "message_id": decision.target_message_id,
                "text": card_html,
                "parse_mode": "HTML",
            }
            if reply_markup:
                edit_payload["reply_markup"] = reply_markup
            if self.tg_call is not None:
                await self.tg_call("editMessageText", edit_payload)
            return {
                "status": "edited",
                "topic_slug": topic_slug,
                "triage_tier": tier,
                "target_message_id": decision.target_message_id,
                "occurrence_count": decision.occurrence_count,
                "similarity": decision.similarity,
                "html": card_html,
                "reply_markup": reply_markup,
            }

        send_payload: dict[str, Any] = {
            "chat_id": chat_id,
            "text": card_html,
            "parse_mode": "HTML",
            "disable_notification": tier == "digest",
        }
        if thread_id:
            send_payload["message_thread_id"] = thread_id
        if reply_markup:
            send_payload["reply_markup"] = reply_markup
        if effect_id:
            send_payload["message_effect_id"] = effect_id

        sent_message_id: int | None = None
        if self.tg_call is not None:
            resp = await self.tg_call("sendMessage", send_payload)
            sent_message_id = (resp.get("result") or {}).get("message_id")
            if sent_message_id:
                await self.live_cards.record_sent(
                    scope_key=scope_key,
                    message_id=int(sent_message_id),
                    text=raw_text,
                    tag=effective_tag,
                )
                reaction_payload = build_reaction_payload(chat_id, int(sent_message_id), reaction_emoji)
                await self.tg_call("setMessageReaction", reaction_payload)

        return {
            "status": "sent",
            "topic_slug": topic_slug,
            "triage_tier": tier,
            "message_id": sent_message_id,
            "message_effect_id": effect_id,
            "reaction": reaction_emoji,
            "html": card_html,
            "reply_markup": reply_markup,
        }

    async def handle_ci_webhook(self, event: CiWebhookEvent, *, chat_id: str | int | None = None) -> dict[str, Any]:
        """Dispatch or edit a repo's single self-healing CI live card."""
        card = await self.live_cards.build_ci_live_card(event)
        resolved_chat = _default_chat_id(chat_id)
        if self.tg_call is not None:
            payload: dict[str, Any] = {
                "chat_id": resolved_chat,
                "text": card["html"],
                "parse_mode": "HTML",
            }
            if card.get("reply_markup"):
                payload["reply_markup"] = card["reply_markup"]
            if card["should_edit"] and card.get("target_message_id"):
                payload["message_id"] = card["target_message_id"]
                await self.tg_call("editMessageText", payload)
            else:
                thread_id = resolve_topic_thread_id(card["topic_slug"])
                if thread_id:
                    payload["message_thread_id"] = thread_id
                resp = await self.tg_call("sendMessage", payload)
                msg_id = (resp.get("result") or {}).get("message_id")
                if msg_id:
                    self.live_cards.bind_ci_message_id(event.owner, event.repo, int(msg_id))
                    card["message_id"] = int(msg_id)
        return card


async def handle_ha_notify(request: Any, pipeline: NotificationPipeline | None = None) -> Any:
    """Preserved aiohttp handler signature for ``POST /api/ha/notify``."""
    from aiohttp import web

    data = await request.json()
    active = pipeline or NotificationPipeline()
    req = NotificationRequest(
        message=str(data.get("message") or ""),
        title=str(data.get("title") or ""),
        topic=data.get("topic"),
        category=str(data.get("category") or "general"),
        severity=data.get("severity"),
        triage_tier=data.get("triage_tier"),
        tag=data.get("tag"),
        replace_tag=data.get("replace_tag"),
        chat_id=data.get("chat_id"),
        milestone=bool(data.get("milestone")),
    )
    result = await active.send_notification(req)
    return web.json_response(result)


async def handle_ha_briefing_context(request: Any, enricher: ContextEnricher | None = None) -> Any:
    """Preserved aiohttp handler signature for ``GET /api/ha/briefing-context``."""
    from aiohttp import web

    active = enricher or ContextEnricher()
    return web.json_response({"context": await active.gather_context()})


def wire_api_server_handlers(app: Any, adapter: Any = None) -> None:
    """Register HA notification and briefing-context routes on an aiohttp app."""
    app.router.add_post("/api/ha/notify", handle_ha_notify)
    app.router.add_get("/api/ha/briefing-context", handle_ha_briefing_context)
    logger.info("telegram-intelligence API handlers registered (adapter=%s)", bool(adapter))


__all__ = [
    "NotificationPipeline",
    "NotificationRequest",
    "handle_ha_briefing_context",
    "handle_ha_notify",
    "wire_api_server_handlers",
]
