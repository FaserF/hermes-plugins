"""Fleet node status and AGY quota summary endpoints migrated from Jarvis Hub."""

from __future__ import annotations

import asyncio
import json
import os
import time
from pathlib import Path
from typing import Any

from domain_common import env_url, fetch_json, hub_api_headers, probe_services
from fastapi import APIRouter

router = APIRouter(tags=["fleet", "agy"])


def _configured_nodes() -> tuple[dict[str, Any], ...]:
    """Build compute worker descriptors strictly from environment variables."""
    return (
        {
            "id": "primary",
            "label": "Primary VM",
            "role": "Always-on control plane (ARM64)",
            "url": env_url("JARVIS_FLEET_NODE_PRIMARY_URL"),
            "ok_codes": (200, 401),
            "external_url": env_url("JARVIS_FLEET_NODE_PRIMARY_PUBLIC_URL"),
        },
        {
            "id": "compute-worker",
            "label": "Compute Worker",
            "role": "On-demand DinD build & test worker",
            "url": env_url("JARVIS_FLEET_NODE_WORKER_URL"),
            "ok_codes": (200, 401),
            "external_url": env_url("JARVIS_FLEET_NODE_WORKER_PUBLIC_URL"),
        },
        {
            "id": "home-assistant",
            "label": "Home Assistant",
            "role": "Smart home & integration host",
            "url": env_url("JARVIS_FLEET_HA_URL"),
            "ok_codes": (200, 401),
            "external_url": env_url("JARVIS_FLEET_HA_PUBLIC_URL"),
        },
    )


def _read_agy_overview_file() -> dict[str, Any] | None:
    path_str = os.getenv("AGY_OVERVIEW_FILE", "").strip()
    if not path_str:
        return None
    path = Path(path_str)
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (OSError, json.JSONDecodeError):
        return None


@router.get("/fleet/nodes")
async def fleet_nodes() -> dict[str, Any]:
    """Return fleet telemetry delegating to faserf-agy-suite plugin when available."""
    suite_url = env_url("AGY_SUITE_PLUGIN_URL")
    if suite_url:
        res = await asyncio.to_thread(fetch_json, f"{suite_url}/fleet", headers=hub_api_headers())
        if res.get("ok"):
            return {"ts": int(time.time()), "source": "faserf_agy_suite", **res}
    nodes = await probe_services(_configured_nodes())
    up = sum(1 for item in nodes if item["ok"])
    configured = sum(1 for item in nodes if item["configured"])
    return {
        "ts": int(time.time()),
        "nodes": nodes,
        "summary": {"up": up, "configured": configured, "total": len(nodes)},
    }


@router.get("/agy/overview")
async def agy_overview() -> dict[str, Any]:
    """Return cached, ToS-safe AGY quota & account rotation overview (delegates to faserf-agy-suite)."""
    suite_url = env_url("AGY_SUITE_PLUGIN_URL")
    if suite_url:
        res = await asyncio.to_thread(fetch_json, f"{suite_url}/quota", headers=hub_api_headers())
        if res.get("ok"):
            return {"ts": int(time.time()), "source": "faserf_agy_suite", "ok": True, "overview": res}

    cached = await asyncio.to_thread(_read_agy_overview_file)
    if cached is not None:
        return {"ts": int(time.time()), "source": "local_cache", "ok": True, "overview": cached}

    hub_base = env_url("JARVIS_FLEET_HUB_BASE_URL")
    if hub_base:
        res = await asyncio.to_thread(fetch_json, f"{hub_base}/api/agy/overview", headers=hub_api_headers())
        return {"ts": int(time.time()), "source": "hub_api", **res}

    return {
        "ts": int(time.time()),
        "source": "unconfigured",
        "ok": False,
        "error": "Set AGY_OVERVIEW_FILE or JARVIS_FLEET_HUB_BASE_URL to enable AGY quota telemetry.",
        "overview": {"nodes": {}},
    }
