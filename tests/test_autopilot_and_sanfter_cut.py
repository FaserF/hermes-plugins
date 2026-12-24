"""Tests for autopilot undo/block callbacks, hard vetoes, and 20 Sanfter Cut jobs."""

from __future__ import annotations

import json
import re
from typing import Any

from tests.conftest import load_plugin, load_submodule

pgvector_mod = load_plugin("pgvector")
autopilot_mod = load_submodule("pgvector", "autopilot_feedback")
feedback_mod = load_submodule("pgvector", "preference_feedback")
jarvis_fleet_mod = load_plugin("jarvis-fleet")
sanfter_cut_mod = load_submodule("jarvis-fleet", "sanfter_cut_jobs")


class FakeAsyncPg:
    def __init__(self) -> None:
        self.executed: list[tuple[str, tuple[Any, ...]]] = []

    async def execute(self, sql: str, *args: Any) -> str:
        self.executed.append((sql, args))
        return "OK"


async def test_autopilot_undo_and_block_callbacks_with_vetoes() -> None:
    conn = FakeAsyncPg()
    undone_ids: list[str] = []

    undo_res = await feedback_mod.handle_telegram_callback(
        "autopilot:undo:act_42:lighting",
        pg_conn=conn,
        user_id="owner",
        undo_executor=lambda action_id: undone_ids.append(action_id),
    )
    assert undo_res is not None
    assert undo_res["status"] == "undone"
    assert undo_res["action_id"] == "act_42"
    assert undo_res["cooldown_minutes"] == 60
    assert undo_res["hard_vetoes"]["manual_override_active"] is True
    assert undone_ids == ["act_42"]
    assert "dein" not in undo_res["reply_text"] or "Sie" not in undo_res["reply_text"]

    block_res = await feedback_mod.handle_telegram_callback(
        "autopilot:block:evening_dim:lighting",
        pg_conn=conn,
        user_id="owner",
    )
    assert block_res is not None
    assert block_res["status"] == "blocked"
    assert block_res["pattern_id"] == "evening_dim"
    sql_dump = "\n".join(sql for sql, _ in conn.executed)
    assert "ON CONFLICT (category, key) DO UPDATE" in sql_dump
    assert "ON CONFLICT (category) DO UPDATE" in sql_dump


def test_autopilot_hard_vetoes_guest_sleep_and_60m_override() -> None:
    # Guest mode blocks even full_autonomous
    d_guest = autopilot_mod.enforce_autopilot_vetoes(
        "lighting", mode="full_autonomous", guest_mode=True, action_id="a1"
    )
    assert d_guest.allowed is False
    assert d_guest.vetoed is True
    assert d_guest.reason == "guest_mode"

    # Sleep mode blocks even full_autonomous
    d_sleep = autopilot_mod.enforce_autopilot_vetoes("climate", mode="full_autonomous", sleep_mode=True, action_id="a2")
    assert d_sleep.allowed is False
    assert d_sleep.vetoed is True
    assert d_sleep.reason == "sleep_mode"

    # 60m manual override blocks at 45m, allows at 65m
    d_override = autopilot_mod.enforce_autopilot_vetoes(
        "lighting",
        mode="comfort_autopilot",
        manual_override_active=True,
        minutes_since_manual_override=45,
        action_id="a3",
    )
    assert d_override.allowed is False
    assert d_override.vetoed is True
    assert d_override.reason == "manual_override_active"

    d_expired = autopilot_mod.enforce_autopilot_vetoes(
        "lighting",
        mode="comfort_autopilot",
        manual_override_active=True,
        minutes_since_manual_override=65,
        action_id="a4",
    )
    assert d_expired.allowed is True
    assert d_expired.vetoed is False

    # Blocked pattern is vetoed
    d_blocked = autopilot_mod.enforce_autopilot_vetoes(
        "lighting",
        mode="full_autonomous",
        pattern_id="evening_dim",
        blocked_patterns={"evening_dim"},
    )
    assert d_blocked.allowed is False
    assert d_blocked.vetoed is True
    assert d_blocked.reason == "pattern_blocked"


def test_sanfter_cut_20_jobs_registered_and_privacy_clean() -> None:
    class RecordingCtx:
        def __init__(self) -> None:
            self.jobs: list[dict[str, Any]] = []

        def register_jobs(self, jobs: list[dict[str, Any]]) -> None:
            self.jobs.extend(jobs)

    ctx = RecordingCtx()
    jarvis_fleet_mod.register(ctx)
    assert len(ctx.jobs) == 20
    assert len(sanfter_cut_mod.SANFTER_CUT_JOBS) == 20
    assert sanfter_cut_mod.get_sanfter_cut_job("morning_home_briefing") is not None
    assert sanfter_cut_mod.get_sanfter_cut_job("sport_bouldering_weekly_poll") is not None

    manifest = sanfter_cut_mod.build_sanfter_cut_manifest(
        env={"HERMES_TOPIC_IDS_JSON": json.dumps({"infra": 900001, "commute": 900002})}
    )
    assert manifest["total_jobs"] == 20
    by_id = {j["hermes_job_id"]: j for j in manifest["jobs"]}
    assert by_id["morning_home_briefing"]["thread_id"] == 900002
    assert by_id["komodo_nightly_maintenance"]["thread_id"] == 900001
    assert "thread_id" not in by_id["evening_home_digest"]

    src = open(sanfter_cut_mod.__file__, encoding="utf-8").read()
    assert "fabiseitz" not in src
    assert "100.64." not in src
    assert "900001" not in src
    assert not re.search(r"\b3[01]\d{4}\b", src)
