"""Autopilot ``undo`` / ``block`` callback handlers and hard-veto guardrails."""

from __future__ import annotations

import inspect
import logging
import os
import re
import sys
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from faserf_ai_core.autopilot import (  # noqa: E402
    AutopilotConfig,
    AutopilotDecision,
    AutopilotDomain,
    AutopilotMode,
    evaluate_autopilot_guardrails,
)
from faserf_ai_core.telegram.html_renderer import enforce_du_form  # noqa: E402

logger = logging.getLogger("hermes.plugins.pgvector.autopilot")

DEFAULT_MANUAL_OVERRIDE_MINUTES = 60

_AUTOPILOT_CB_RE = re.compile(
    r"^autopilot:(?P<action>undo|block):(?P<target>[a-zA-Z0-9_.-]{1,64})(?::(?P<domain>[a-zA-Z0-9_.-]{1,32}))?$"
)


@dataclass(slots=True)
class AutopilotCallbackEvent:
    """Normalized ``autopilot:undo`` or ``autopilot:block`` Telegram callback."""

    action: str
    target: str
    domain: str
    reply_text: str
    source: str = "telegram_callback"
    user_id: str = ""


def parse_autopilot_callback(
    data: str, *, user_id: str = "", default_domain: str = "lighting"
) -> AutopilotCallbackEvent | None:
    """Parse ``autopilot:undo:<action_id>`` or ``autopilot:block:<pattern_id>``."""
    match = _AUTOPILOT_CB_RE.match((data or "").strip())
    if not match:
        return None
    action = match.group("action").lower()
    target = match.group("target")
    domain = (match.group("domain") or default_domain).strip().lower()
    if action == "undo":
        msg = (
            f"Aktion '{target}' rückgängig gemacht — manueller Vorrang für "
            f"{DEFAULT_MANUAL_OVERRIDE_MINUTES} Minuten aktiv."
        )
    else:
        msg = f"Muster '{target}' dauerhaft blockiert — wird nicht mehr automatisch ausgeführt."
    return AutopilotCallbackEvent(
        action=action,
        target=target,
        domain=domain,
        reply_text=enforce_du_form(msg),
        user_id=str(user_id or ""),
    )


def enforce_autopilot_vetoes(
    domain: AutopilotDomain | str = AutopilotDomain.LIGHTING,
    *,
    mode: AutopilotMode | str = AutopilotMode.COMFORT_AUTOPILOT,
    action_id: str | None = None,
    pattern_id: str | None = None,
    guest_mode: bool = False,
    sleep_mode: bool = False,
    manual_override_active: bool = False,
    minutes_since_manual_override: float | None = None,
    cooldown_minutes: int = DEFAULT_MANUAL_OVERRIDE_MINUTES,
    blocked_patterns: Iterable[str] = (),
    gated_host: bool = False,
    target_host: str | None = None,
    critical_power_cut: bool = False,
    external_third_party_recipient: bool = False,
    is_high_impact: bool = False,
) -> AutopilotDecision:
    """Evaluate autopilot hard vetoes (``guest_mode``, ``sleep_mode``, 60m override)."""
    norm_domain = domain if isinstance(domain, AutopilotDomain) else AutopilotDomain(str(domain).strip().lower())
    norm_mode = mode if isinstance(mode, AutopilotMode) else AutopilotMode(str(mode).strip().lower())
    if pattern_id and pattern_id in set(blocked_patterns):
        return AutopilotDecision(
            domain=norm_domain,
            mode=norm_mode,
            allowed=False,
            should_suggest=False,
            should_record_learning=norm_mode != AutopilotMode.OFF,
            vetoed=True,
            reason="pattern_blocked",
        )
    cfg = AutopilotConfig(
        default_mode=norm_mode,
        cooldown_minutes=max(0, int(cooldown_minutes)),
    )
    return evaluate_autopilot_guardrails(
        norm_domain,
        cfg,
        mode=norm_mode,
        action_id=action_id,
        pattern_id=pattern_id,
        guest_mode=guest_mode,
        sleep_mode=sleep_mode,
        manual_override_active=manual_override_active,
        minutes_since_manual_override=minutes_since_manual_override,
        gated_host=gated_host,
        target_host=target_host,
        critical_power_cut=critical_power_cut,
        external_third_party_recipient=external_third_party_recipient,
        is_high_impact=is_high_impact,
    )


async def apply_autopilot_callback(
    pg_conn: Any,
    event: AutopilotCallbackEvent,
    *,
    guest_mode: bool = False,
    sleep_mode: bool = False,
    manual_override_active: bool = False,
    minutes_since_manual_override: float | None = None,
    cooldown_minutes: int = DEFAULT_MANUAL_OVERRIDE_MINUTES,
    undo_executor: Callable[[str], Any] | None = None,
) -> dict[str, Any]:
    """Persist ``autopilot:undo`` / ``autopilot:block`` state & return veto metadata."""
    now = datetime.now(tz=UTC)
    eff_cooldown = max(1, int(cooldown_minutes))
    hard_vetoes = {
        "guest_mode": bool(guest_mode),
        "sleep_mode": bool(sleep_mode),
        "manual_override_active": bool(
            event.action == "undo"
            or (
                manual_override_active
                and (minutes_since_manual_override is None or minutes_since_manual_override < eff_cooldown)
            )
        ),
    }

    if event.action == "undo":
        override_until = now + timedelta(minutes=eff_cooldown)
        if undo_executor is not None:
            res = undo_executor(event.target)
            if inspect.isawaitable(res):
                await res
        if pg_conn is None:
            logger.warning("autopilot_feedback: no PG connection for undo=%s", event.target)
            return {
                "status": "undone",
                "persisted": False,
                "action": "undo",
                "action_id": event.target,
                "domain": event.domain,
                "cooldown_minutes": eff_cooldown,
                "manual_override_until": override_until.isoformat(),
                "hard_vetoes": hard_vetoes,
                "reply_text": event.reply_text,
            }

        await pg_conn.execute(
            "INSERT INTO semantic_preferences "
            "(category, key, value, source, confidence, valid_until, updated_at) "
            "VALUES ($1, $2, $3, $4, $5, $6, NOW()) "
            "ON CONFLICT (category, key) DO UPDATE SET "
            "value = EXCLUDED.value, source = EXCLUDED.source, "
            "confidence = GREATEST(semantic_preferences.confidence, EXCLUDED.confidence), "
            "valid_until = EXCLUDED.valid_until, updated_at = NOW();",
            f"autopilot_{event.domain}",
            f"override_{event.domain}",
            f"undo:{event.target}:cooldown={eff_cooldown}m",
            event.source,
            0.95,
            override_until,
        )
        await pg_conn.execute(
            "INSERT INTO user_preference_weights "
            "(category, accepted_count, rejected_count, weight, recommended_tier, updated_at) "
            "VALUES ($1, 0, 1, 0.55, 'normal', NOW()) "
            "ON CONFLICT (category) DO UPDATE SET "
            "rejected_count = user_preference_weights.rejected_count + 1, "
            "weight = GREATEST(0.05, user_preference_weights.weight - 0.12), "
            "updated_at = NOW();",
            f"autopilot_{event.domain}",
        )
        return {
            "status": "undone",
            "persisted": True,
            "action": "undo",
            "action_id": event.target,
            "domain": event.domain,
            "cooldown_minutes": eff_cooldown,
            "manual_override_until": override_until.isoformat(),
            "hard_vetoes": hard_vetoes,
            "reply_text": event.reply_text,
        }

    # action == "block"
    if pg_conn is None:
        logger.warning("autopilot_feedback: no PG connection for block=%s", event.target)
        return {
            "status": "blocked",
            "persisted": False,
            "action": "block",
            "pattern_id": event.target,
            "domain": event.domain,
            "hard_vetoes": hard_vetoes,
            "reply_text": event.reply_text,
        }

    await pg_conn.execute(
        "INSERT INTO semantic_preferences "
        "(category, key, value, source, confidence, valid_until, updated_at) "
        "VALUES ($1, $2, $3, $4, $5, NULL, NOW()) "
        "ON CONFLICT (category, key) DO UPDATE SET "
        "value = EXCLUDED.value, source = EXCLUDED.source, "
        "confidence = 1.0, valid_until = NULL, updated_at = NOW();",
        "autopilot_block",
        f"block_{event.target}",
        f"blocked:{event.domain}",
        event.source,
        1.0,
    )
    await pg_conn.execute(
        "INSERT INTO user_preference_weights "
        "(category, accepted_count, rejected_count, weight, recommended_tier, updated_at) "
        "VALUES ($1, 0, 1, 0.25, 'digest', NOW()) "
        "ON CONFLICT (category) DO UPDATE SET "
        "rejected_count = user_preference_weights.rejected_count + 1, "
        "weight = GREATEST(0.05, user_preference_weights.weight - 0.25), "
        "recommended_tier = 'digest', updated_at = NOW();",
        f"autopilot_{event.domain}",
    )
    return {
        "status": "blocked",
        "persisted": True,
        "action": "block",
        "pattern_id": event.target,
        "domain": event.domain,
        "hard_vetoes": hard_vetoes,
        "reply_text": event.reply_text,
    }


async def handle_autopilot_callback(
    data: str,
    *,
    pg_conn: Any = None,
    user_id: str = "",
    guest_mode: bool = False,
    sleep_mode: bool = False,
    manual_override_active: bool = False,
    minutes_since_manual_override: float | None = None,
    cooldown_minutes: int = DEFAULT_MANUAL_OVERRIDE_MINUTES,
    undo_executor: Callable[[str], Any] | None = None,
) -> dict[str, Any] | None:
    """Handle ``autopilot:undo:<id>`` and ``autopilot:block:<pattern>`` callbacks."""
    event = parse_autopilot_callback(data, user_id=user_id)
    if event is None:
        return None
    return await apply_autopilot_callback(
        pg_conn,
        event,
        guest_mode=guest_mode,
        sleep_mode=sleep_mode,
        manual_override_active=manual_override_active,
        minutes_since_manual_override=minutes_since_manual_override,
        cooldown_minutes=cooldown_minutes,
        undo_executor=undo_executor,
    )


__all__ = [
    "DEFAULT_MANUAL_OVERRIDE_MINUTES",
    "AutopilotCallbackEvent",
    "apply_autopilot_callback",
    "enforce_autopilot_vetoes",
    "handle_autopilot_callback",
    "parse_autopilot_callback",
]
