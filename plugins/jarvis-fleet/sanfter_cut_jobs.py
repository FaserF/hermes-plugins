"""Sanfter Cut Wave 2C job definitions (20 HA automations -> native Hermes jobs).

Strictly stores canonical topic slugs only (resolved dynamically at runtime via
``faserf_ai_core.topics.resolve_thread_id`` from environment or YAML config).
Zero private domains, Tailscale IPs, or personal chat/topic IDs are stored here.
"""

from __future__ import annotations

import logging
import os
import sys
from collections.abc import Mapping
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

from faserf_ai_core.topics import TOPIC_SLUGS, resolve_thread_id  # noqa: E402

logger = logging.getLogger("hermes.plugins.jarvis_fleet.sanfter_cut")

WAVE_ID = "P2_to_2C"
HA_CUTOVER_HELPER = "input_boolean.hermes_native_schedules_active"
GATEWAY_HEALTH_BINARY_SENSOR = "binary_sensor.hermes_agent_gateway_gateway_konnektivitat"


@dataclass(frozen=True, slots=True)
class SanfterCutJob:
    """Definition of a single Sanfter Cut migrated automation job."""

    ha_automation_id: str
    hermes_job_id: str
    category: str
    schedule: dict[str, Any]
    topic: str
    gate_in_ha: str

    def to_dict(
        self,
        *,
        env: Mapping[str, str] | None = None,
        yaml_path: str | Path | None = None,
    ) -> dict[str, Any]:
        """Serialize job definition with optional runtime-resolved ``thread_id``."""
        payload = asdict(self)
        tid = resolve_thread_id(self.topic, env=env, yaml_path=yaml_path)
        if tid is not None:
            payload["thread_id"] = tid
        return payload


def _job(
    ha_automation_id: str,
    hermes_job_id: str,
    category: str,
    schedule: dict[str, Any],
    topic: str,
    gate_in_ha: str,
) -> SanfterCutJob:
    if topic not in TOPIC_SLUGS:
        raise ValueError(f"Unsupported canonical topic slug {topic!r} for {hermes_job_id}")
    return SanfterCutJob(
        ha_automation_id=ha_automation_id,
        hermes_job_id=hermes_job_id,
        category=category,
        schedule=schedule,
        topic=topic,
        gate_in_ha=gate_in_ha,
    )


_GATE_DEFAULT = "Gated when input_boolean.hermes_native_schedules_active == 'on' and Hermes gateway is connected."
_GATE_FINANCE = "Blueprint-backed; Wave 2C migrates to Hermes Finance plugin & disables HA blueprint entry on cutover."

SANFTER_CUT_JOBS: tuple[SanfterCutJob, ...] = (
    _job(
        "smart_morning_home_briefing",
        "morning_home_briefing",
        "ai_briefing",
        {
            "workday_cron": "30 9 * * 1-5",
            "weekend_cron": "0 10 * * 0,6",
            "ha_event_bridge": "fabian_morning_wake_briefing",
        },
        "commute",
        "Gated when input_boolean.hermes_native_schedules_active == 'on' and Hermes gateway is connected (fallback remains active if gateway offline).",
    ),
    _job(
        "smart_evening_digest",
        "evening_home_digest",
        "ai_briefing",
        {"helper_time": "input_datetime.smart_evening_digest_time", "default_cron": "0 21 * * *"},
        "smarthome",
        _GATE_DEFAULT,
    ),
    _job(
        "komodo_scheduled_procedures",
        "komodo_nightly_maintenance",
        "infra_cloud",
        {"crons": ["0 1 * * *", "45 3 * * *", "45 4 * * *", "0 6 * * *"]},
        "infra",
        _GATE_DEFAULT,
    ),
    _job(
        "agy_headless_telegram_commands",
        "agy_fleet_command_router",
        "ai_fleet",
        {
            "commands": [
                "/agy_status",
                "/agy_switch",
                "/agy_switch_oracle",
                "/agy_switch_dell",
                "/agy_switch_ha",
                "/agy_refresh",
                "/agy_resume",
            ]
        },
        "devices",
        _GATE_DEFAULT,
    ),
    _job(
        "agy_headless_quota_recovered_6h",
        "agy_fleet_quota_recovery_watch",
        "ai_fleet",
        {"event_driven": "sensor.*_healthy_accounts > 0 after >= 6h outage"},
        "devices",
        _GATE_DEFAULT,
    ),
    _job(
        "agy_headless_fleet_events",
        "agy_fleet_event_relay",
        "ai_fleet",
        {
            "events": [
                "agy_headless_tos_alert",
                "agy_headless_reauth_required",
                "agy_headless_quota_exhausted",
                "agy_headless_handoff_triggered",
                "agy_headless_failure_diagnosed",
                "agy_headless_unfinished_task",
            ]
        },
        "infra",
        _GATE_DEFAULT,
    ),
    _job(
        "finance_hub_tx_telegram_fabian",
        "finance_hub_transaction_alert",
        "finance_cloud",
        {"state_watch": "sensor.*_last_transaction*"},
        "finance",
        _GATE_FINANCE,
    ),
    _job(
        "finance_hub_reauth_telegram_fabian",
        "finance_hub_psd2_reauth_watch",
        "finance_cloud",
        {"state_watch": "binary_sensor.*_bank_connection*"},
        "finance",
        _GATE_FINANCE,
    ),
    _job(
        "finance_hub_budget_telegram_fabian",
        "finance_hub_cashflow_guard",
        "finance_cloud",
        {"numeric_watch": "sensor.wealth_portfolio_hub_net_cashflow_30d_2 < 0"},
        "finance",
        _GATE_FINANCE,
    ),
    _job(
        "finance_hub_weekly_ai_insights",
        "finance_hub_weekly_insights",
        "finance_ai",
        {"cron": "0 7 * * 0"},
        "finance",
        _GATE_DEFAULT,
    ),
    _job(
        "smart_gaming_freebies_and_deals",
        "gaming_freebies_and_price_watch",
        "cloud_deals",
        {"cron": "0 18 * * 4", "state_watch": "binary_sensor.gamesfree_* / mydealz"},
        "comms",
        _GATE_DEFAULT,
    ),
    _job(
        "morphe_autobuilds_telegram_notify",
        "morphe_autobuilds_webhook",
        "ci_cd",
        {"webhook": "morphe_autobuilds"},
        "code",
        _GATE_DEFAULT,
    ),
    _job(
        "foodsharing_hub",
        "foodsharing_basket_and_fairteiler_watch",
        "cloud_social",
        {"state_watch": "sensor.foodsharing_*"},
        "comms",
        _GATE_DEFAULT,
    ),
    _job(
        "smart_personal_admin_and_calendars",
        "personal_admin_birthdays_paperless",
        "ai_admin",
        {
            "crons": ["30 8 * * *", "0 17 * * 0"],
            "calendars": ["calendar.birthdays", "calendar.foodsharing_pickups", "calendar.dieliga_*"],
        },
        "comms",
        _GATE_DEFAULT,
    ),
    _job(
        "shielddns_protection_guard",
        "shielddns_fleet_guard",
        "infra_network",
        {"state_watch": "integration_entities('shielddns')"},
        "infra",
        "Local filter auto-reenable stays active in HA; alert notifications yield to Hermes when hermes_native_schedules_active == 'on'.",
    ),
    _job(
        "smart_infra_and_sentinel_guardian",
        "oracle_and_sentinel_fleet_watch",
        "infra_cloud",
        {
            "state_watch": [
                "sensor.oracle_vm_freier_speicherplatz",
                "sensor.ha_sentinel_config_sync_status",
                "binary_sensor.ha_sentinel_security_advisory_alert",
            ]
        },
        "infra",
        "Local WiFi/HA-Sentinel watches stay active; Oracle disk & cloud fleet checks yield to Hermes when hermes_native_schedules_active == 'on'.",
    ),
    _job(
        "remind_for_gruppentreffen",
        "social_gruppentreffen_reminder",
        "social_schedule",
        {"cron": "0 18 * * *"},
        "comms",
        _GATE_DEFAULT,
    ),
    _job(
        "remind_for_board_game_events",
        "social_boardgame_poll",
        "social_schedule",
        {"cron": "0 18 * * *"},
        "comms",
        _GATE_DEFAULT,
    ),
    _job(
        "telegram_squash",
        "sport_squash_weekly_poll",
        "social_schedule",
        {"cron": "0 19 * * 0"},
        "comms",
        _GATE_DEFAULT,
    ),
    _job(
        "remind_for_bouldern",
        "sport_bouldering_weekly_poll",
        "social_schedule",
        {"cron": "30 19 * * 0"},
        "comms",
        _GATE_DEFAULT,
    ),
)


def get_sanfter_cut_jobs() -> tuple[SanfterCutJob, ...]:
    """Return all 20 Sanfter Cut job definitions."""
    return SANFTER_CUT_JOBS


def get_sanfter_cut_job(hermes_job_id: str) -> SanfterCutJob | None:
    """Look up a Sanfter Cut job definition by ``hermes_job_id``."""
    target = (hermes_job_id or "").strip()
    for job in SANFTER_CUT_JOBS:
        if job.hermes_job_id == target:
            return job
    return None


def build_sanfter_cut_manifest(
    *,
    env: Mapping[str, str] | None = None,
    yaml_path: str | Path | None = None,
) -> dict[str, Any]:
    """Build the full Wave 2C Sanfter Cut manifest dictionary."""
    return {
        "wave": WAVE_ID,
        "ha_cutover_helper": HA_CUTOVER_HELPER,
        "gateway_health_binary_sensor": GATEWAY_HEALTH_BINARY_SENSOR,
        "total_jobs": len(SANFTER_CUT_JOBS),
        "jobs": [job.to_dict(env=env, yaml_path=yaml_path) for job in SANFTER_CUT_JOBS],
    }


def register_sanfter_cut_jobs(
    ctx: Any,
    *,
    env: Mapping[str, str] | None = None,
    yaml_path: str | Path | None = None,
) -> list[dict[str, Any]]:
    """Register all 20 Sanfter Cut jobs with a Hermes PluginManager context."""
    serialized = [job.to_dict(env=env, yaml_path=yaml_path) for job in SANFTER_CUT_JOBS]
    if hasattr(ctx, "register_jobs"):
        ctx.register_jobs(serialized)
    elif hasattr(ctx, "register_job"):
        for item in serialized:
            ctx.register_job(item["hermes_job_id"], item)
    elif hasattr(ctx, "__dict__"):
        ctx.sanfter_cut_jobs = serialized
    logger.info("Registered %d Sanfter Cut Wave 2C job definitions", len(serialized))
    return serialized


__all__ = [
    "GATEWAY_HEALTH_BINARY_SENSOR",
    "HA_CUTOVER_HELPER",
    "SANFTER_CUT_JOBS",
    "WAVE_ID",
    "SanfterCutJob",
    "build_sanfter_cut_manifest",
    "get_sanfter_cut_job",
    "get_sanfter_cut_jobs",
    "register_sanfter_cut_jobs",
]
