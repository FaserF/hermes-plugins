"""Personalized news digest and Hermes memory/knowledge-graph status endpoints."""

from __future__ import annotations

import asyncio
import time
from typing import Any

from domain_common import env_url, fetch_json, hub_api_headers
from fastapi import APIRouter, Query

router = APIRouter(tags=["news", "memory"])

ALLOWED_TOPICS = frozenset({"headlines", "tech", "finance"})


@router.get("/news/summary")
async def news_summary(
    topic: str = Query(default="headlines", description="Feed topic (headlines, tech, finance)"),
) -> dict[str, Any]:
    """Return read-only news feed summary from the configured Hub backend."""
    selected = topic.strip().lower()
    if selected not in ALLOWED_TOPICS:
        selected = "headlines"

    hub_base = env_url("JARVIS_FLEET_HUB_BASE_URL")
    if not hub_base:
        return {
            "ts": int(time.time()),
            "configured": False,
            "ok": False,
            "topic": selected,
            "items": [],
            "error": "Set JARVIS_FLEET_HUB_BASE_URL to enable news digest polling.",
        }

    res = await asyncio.to_thread(
        fetch_json,
        f"{hub_base}/api/news/feed?category={selected}",
        headers=hub_api_headers(),
    )
    payload = res.get("data") if isinstance(res.get("data"), dict) else {}
    items = payload.get("items", []) if isinstance(payload, dict) else []
    return {
        "ts": int(time.time()),
        "configured": True,
        "ok": res["ok"],
        "topic": selected,
        "count": len(items) if isinstance(items, list) else 0,
        "items": items[:15] if isinstance(items, list) else [],
        "error": res.get("error"),
    }


@router.get("/memory/status")
async def memory_status(
    q: str = Query(default="", description="Optional search filter"),
) -> dict[str, Any]:
    """Return read-only Hermes memory & knowledge graph health/counts."""
    hub_base = env_url("JARVIS_FLEET_HUB_BASE_URL")
    if not hub_base:
        return {
            "ts": int(time.time()),
            "configured": False,
            "ok": False,
            "error": "Set JARVIS_FLEET_HUB_BASE_URL to enable memory graph status.",
            "core_count": 0,
            "graph_count": 0,
        }

    suffix = f"?q={q.strip()}" if q.strip() else ""
    res = await asyncio.to_thread(fetch_json, f"{hub_base}/api/memory{suffix}", headers=hub_api_headers())
    payload = res.get("data") if isinstance(res.get("data"), dict) else {}
    core = payload.get("core", []) if isinstance(payload, dict) else []
    graph = payload.get("graph", []) if isinstance(payload, dict) else []
    return {
        "ts": int(time.time()),
        "configured": True,
        "ok": res["ok"],
        "core_count": len(core) if isinstance(core, list) else 0,
        "graph_count": len(graph) if isinstance(graph, list) else 0,
        "error": res.get("error"),
    }
