"""Telegram feedback callback and reaction wiring into PG19 preference tables."""

from __future__ import annotations

import logging
import os
import re
import sys
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from faserf_ai_core.telegram.html_renderer import enforce_du_form  # noqa: E402

from .autopilot_feedback import (  # noqa: E402
    enforce_autopilot_vetoes,
    handle_autopilot_callback,
)

logger = logging.getLogger("hermes.plugins.pgvector.feedback")

_CALLBACK_RE = re.compile(
    r"^(?P<prefix>fb|feedback):(?P<action>up|helpful|snooze|2h|less|mute|down):(?P<category>[a-zA-Z0-9_.:-]{1,64})(?::(?P<ref>[a-zA-Z0-9_.:-]{1,64}))?$"
)

_REACTION_TO_ACTION: dict[str, tuple[str, float, str]] = {
    "\U0001f44d": ("up", 0.08, "Danke für dein Feedback — ich priorisiere das weiter."),
    "\u2705": ("up", 0.05, "Alles klar, als hilfreich markiert."),
    "\u26a1": ("up", 0.04, "Super, bleibt aktiv."),
    "\u23f0": ("snooze", 0.0, "Für 2h pausiert — ich melde mich danach wieder."),
    "\U0001f507": ("less", -0.18, "Alles klar, ich melde mich dazu ab jetzt seltener."),
    "\U0001f44e": ("less", -0.15, "Verstanden, ich schraube die Häufigkeit runter."),
}

_ACTION_CONFIG: dict[str, tuple[str, int, int, float, int, str]] = {
    "up": ("up", 1, 0, 0.08, 0, "Danke für dein Feedback — ich priorisiere das weiter."),
    "helpful": ("up", 1, 0, 0.08, 0, "Danke für dein Feedback — ich priorisiere das weiter."),
    "snooze": ("snooze", 0, 0, -0.02, 120, "Für 2h pausiert — ich melde mich danach wieder."),
    "2h": ("snooze", 0, 0, -0.02, 120, "Für 2h pausiert — ich melde mich danach wieder."),
    "less": ("less", 0, 1, -0.18, 0, "Alles klar, ich melde mich dazu ab jetzt seltener."),
    "mute": ("less", 0, 1, -0.18, 0, "Alles klar, ich melde mich dazu ab jetzt seltener."),
    "down": ("less", 0, 1, -0.15, 0, "Verstanden, ich schraube die Häufigkeit runter."),
}


@dataclass(slots=True)
class FeedbackEvent:
    """Normalized Telegram feedback event mapped to preference updates."""

    action: str
    category: str
    accepted_delta: int
    rejected_delta: int
    weight_delta: float
    snooze_minutes: int
    reply_text: str
    source: str
    ref_id: str = ""
    user_id: str = ""


def parse_feedback_callback(data: str, *, user_id: str = "") -> FeedbackEvent | None:
    """Parse ``fb:<action>:<category>[:<ref>]`` callback data into a ``FeedbackEvent``."""
    match = _CALLBACK_RE.match((data or "").strip())
    if not match:
        return None
    raw_action = match.group("action").lower()
    cfg = _ACTION_CONFIG.get(raw_action)
    if not cfg:
        return None
    norm_action, acc, rej, delta, snooze_m, msg = cfg
    return FeedbackEvent(
        action=norm_action,
        category=match.group("category").lower(),
        accepted_delta=acc,
        rejected_delta=rej,
        weight_delta=delta,
        snooze_minutes=snooze_m,
        reply_text=enforce_du_form(msg),
        source="telegram_callback",
        ref_id=match.group("ref") or "",
        user_id=str(user_id or ""),
    )


def parse_reaction_feedback(
    emoji: str,
    category: str,
    *,
    user_id: str = "",
    ref_id: str = "",
) -> FeedbackEvent | None:
    """Map a Telegram reaction emoji to a ``FeedbackEvent``."""
    mapped = _REACTION_TO_ACTION.get((emoji or "").strip())
    if not mapped:
        return None
    action, delta, msg = mapped
    return FeedbackEvent(
        action=action,
        category=(category or "general").strip().lower(),
        accepted_delta=1 if action == "up" else 0,
        rejected_delta=1 if action == "less" else 0,
        weight_delta=delta,
        snooze_minutes=120 if action == "snooze" else 0,
        reply_text=enforce_du_form(msg),
        source="telegram_reaction",
        ref_id=ref_id,
        user_id=str(user_id or ""),
    )


def _recommended_tier(action: str, delta: float) -> str:
    if action == "less" or delta <= -0.15:
        return "digest"
    if action == "snooze":
        return "normal"
    return "normal"


async def apply_feedback(pg_conn: Any, event: FeedbackEvent) -> dict[str, Any]:
    """Upsert feedback signals into ``user_preference_weights`` and ``semantic_preferences``."""
    if pg_conn is None:
        logger.warning("preference_feedback: no PG connection available for category=%s", event.category)
        return {"status": "skipped", "reason": "no_pg_conn", "reply_text": event.reply_text}

    now = datetime.now(tz=UTC)
    snooze_until = (now + timedelta(minutes=event.snooze_minutes)) if event.snooze_minutes > 0 else None
    pref_key = f"notify_pref_{event.category}"
    pref_value = (
        f"snoozed_until={snooze_until.isoformat()}"
        if snooze_until
        else f"last_feedback={event.action} (source={event.source})"
    )
    confidence = 0.9 if event.action == "less" else (0.85 if event.action == "up" else 0.75)
    tier = _recommended_tier(event.action, event.weight_delta)

    weights_sql = (
        "INSERT INTO user_preference_weights "
        "(category, accepted_count, rejected_count, weight, recommended_tier, updated_at) "
        "VALUES ($1, $2, $3, GREATEST(0.05, LEAST(1.0, 0.70 + $4)), $5, NOW()) "
        "ON CONFLICT (category) DO UPDATE SET "
        "accepted_count = user_preference_weights.accepted_count + EXCLUDED.accepted_count, "
        "rejected_count = user_preference_weights.rejected_count + EXCLUDED.rejected_count, "
        "weight = GREATEST(0.05, LEAST(1.0, user_preference_weights.weight + $4)), "
        "recommended_tier = CASE WHEN EXCLUDED.recommended_tier = 'digest' THEN 'digest' "
        "ELSE user_preference_weights.recommended_tier END, "
        "updated_at = NOW();"
    )
    semantic_sql = (
        "INSERT INTO semantic_preferences "
        "(category, key, value, source, confidence, valid_until, updated_at) "
        "VALUES ($1, $2, $3, $4, $5, $6, NOW()) "
        "ON CONFLICT (category, key) DO UPDATE SET "
        "value = EXCLUDED.value, source = EXCLUDED.source, "
        "confidence = GREATEST(semantic_preferences.confidence, EXCLUDED.confidence), "
        "valid_until = EXCLUDED.valid_until, updated_at = NOW();"
    )

    await pg_conn.execute(
        weights_sql,
        event.category,
        event.accepted_delta,
        event.rejected_delta,
        event.weight_delta,
        tier,
    )
    await pg_conn.execute(
        semantic_sql,
        f"notify_{event.category}",
        pref_key,
        pref_value,
        event.source,
        confidence,
        snooze_until,
    )
    return {
        "status": "updated",
        "action": event.action,
        "category": event.category,
        "recommended_tier": tier,
        "snooze_until": snooze_until.isoformat() if snooze_until else None,
        "reply_text": event.reply_text,
    }


async def handle_telegram_callback(
    data: str,
    *,
    pg_conn: Any = None,
    user_id: str = "",
    guest_mode: bool = False,
    sleep_mode: bool = False,
    manual_override_active: bool = False,
    minutes_since_manual_override: float | None = None,
    undo_executor: Any = None,
) -> dict[str, Any] | None:
    """Process feedback (``fb:...``) or autopilot (``autopilot:undo/block:...``) callbacks."""
    autopilot_res = await handle_autopilot_callback(
        data,
        pg_conn=pg_conn,
        user_id=user_id,
        guest_mode=guest_mode,
        sleep_mode=sleep_mode,
        manual_override_active=manual_override_active,
        minutes_since_manual_override=minutes_since_manual_override,
        undo_executor=undo_executor,
    )
    if autopilot_res is not None:
        return autopilot_res
    event = parse_feedback_callback(data, user_id=user_id)
    if event is None:
        return None
    return await apply_feedback(pg_conn, event)


async def handle_telegram_reaction(
    emoji: str,
    category: str,
    *,
    pg_conn: Any = None,
    user_id: str = "",
    ref_id: str = "",
) -> dict[str, Any] | None:
    """Process a Telegram reaction emoji into preference weights if mapped."""
    event = parse_reaction_feedback(emoji, category, user_id=user_id, ref_id=ref_id)
    if event is None:
        return None
    return await apply_feedback(pg_conn, event)


__all__ = [
    "FeedbackEvent",
    "apply_feedback",
    "enforce_autopilot_vetoes",
    "handle_autopilot_callback",
    "handle_telegram_callback",
    "handle_telegram_reaction",
    "parse_feedback_callback",
    "parse_reaction_feedback",
]
