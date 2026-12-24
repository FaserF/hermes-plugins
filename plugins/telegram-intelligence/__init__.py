"""Telegram intelligence plugin: 10-topic SSoT, live cards, enrichment, and clean audits."""

from __future__ import annotations

import logging
import os
import sys
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from .audit_worker import (  # noqa: E402
    AuditWorker,
    compute_audit_hash,
    is_excluded_system_message,
    sanitize_audit_text,
)
from .context_enricher import ContextEnricher, classify_triage_tier  # noqa: E402
from .ha_notify import (  # noqa: E402
    NotificationPipeline,
    NotificationRequest,
    handle_ha_briefing_context,
    handle_ha_notify,
    wire_api_server_handlers,
)
from .live_cards import (  # noqa: E402
    CiWebhookEvent,
    LiveCardManager,
    build_ci_scope_key,
    is_janitor_review_spam,
)
from .topic_ssot import (  # noqa: E402
    CANONICAL_TOPIC_LIST,
    CANONICAL_TOPICS,
    TopicMeta,
    classify_topic_from_text,
    get_topic_meta,
    get_topic_thread_map,
    resolve_topic_slug,
    resolve_topic_thread_id,
)

logger = logging.getLogger("hermes.plugins.telegram_intelligence")


def register(ctx: Any) -> None:
    """Register Telegram intelligence hooks and API handlers with Hermes PluginManager."""
    pipeline = NotificationPipeline()
    audit_worker = AuditWorker()

    if hasattr(ctx, "register_hook"):
        ctx.register_hook("on_ha_notify", pipeline.send_notification)
        ctx.register_hook("on_ci_webhook", pipeline.handle_ci_webhook)
        ctx.register_hook("on_telegram_incoming", audit_worker.audit_message)
        ctx.register_hook("on_telegram_outgoing", audit_worker.audit_message)
    app = getattr(ctx, "app", None) or getattr(ctx, "api_app", None)
    if app is not None and hasattr(app, "router"):
        wire_api_server_handlers(app)
    logger.info("telegram-intelligence plugin v1.0 registered (topics=%d)", len(CANONICAL_TOPICS))


__all__ = [
    "CANONICAL_TOPICS",
    "CANONICAL_TOPIC_LIST",
    "AuditWorker",
    "CiWebhookEvent",
    "ContextEnricher",
    "LiveCardManager",
    "NotificationPipeline",
    "NotificationRequest",
    "TopicMeta",
    "build_ci_scope_key",
    "classify_topic_from_text",
    "classify_triage_tier",
    "compute_audit_hash",
    "get_topic_meta",
    "get_topic_thread_map",
    "handle_ha_briefing_context",
    "handle_ha_notify",
    "is_excluded_system_message",
    "is_janitor_review_spam",
    "register",
    "resolve_topic_slug",
    "resolve_topic_thread_id",
    "sanitize_audit_text",
    "wire_api_server_handlers",
]
