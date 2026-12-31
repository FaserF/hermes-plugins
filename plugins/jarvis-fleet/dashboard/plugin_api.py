"""Jarvis Fleet dashboard plugin backend — mounted at /api/plugins/jarvis-fleet/.

Provides read-only, secret-free health telemetry and domain summary endpoints
for the self-hosted fleet surrounding Hermes (Jarvis Hub, OmniRoute, MCPHub,
Home Assistant, AGY quotas, finance, NexScore discovery, shop, news, and memory graph).
"""

from __future__ import annotations

import sys
import time
from pathlib import Path
from typing import Any

_DASH_DIR = str(Path(__file__).resolve().parent)
if _DASH_DIR not in sys.path:
    sys.path.insert(0, _DASH_DIR)

from domain_common import env_url, probe_services  # noqa: E402
from domain_finance import router as finance_router  # noqa: E402
from domain_fleet_agy import router as fleet_agy_router  # noqa: E402
from domain_games_shop import router as games_shop_router  # noqa: E402
from domain_news_memory import router as news_memory_router  # noqa: E402
from fastapi import APIRouter  # noqa: E402

router = APIRouter()

DEFAULT_SERVICES: tuple[dict[str, Any], ...] = (
    {
        "id": "hermes-api",
        "label": "Hermes API",
        "role": "ha-hermes-agent & OpenAI API (:8642)",
        "url": env_url("JARVIS_FLEET_HERMES_API_URL", "http://127.0.0.1:8642/health"),
        "ok_codes": (200,),
        "external_url": env_url("JARVIS_FLEET_HERMES_PUBLIC_URL"),
    },
    {
        "id": "jarvis-hub",
        "label": "Jarvis Hub",
        "role": "Webhooks, Media & Mobile-Link RPC (:8090)",
        "url": env_url("JARVIS_FLEET_HUB_URL", "http://jarvis-hub:8090/api/health"),
        "ok_codes": (200,),
        "external_url": env_url("JARVIS_FLEET_HUB_PUBLIC_URL"),
    },
    {
        "id": "omniroute",
        "label": "OmniRoute",
        "role": "LLM Router & Cascades (:20128)",
        "url": env_url("JARVIS_FLEET_OMNIROUTE_URL", "http://omniroute:20128/api/health"),
        "ok_codes": (200,),
        "external_url": env_url("JARVIS_FLEET_OMNIROUTE_PUBLIC_URL"),
    },
    {
        "id": "mcphub",
        "label": "MCPHub",
        "role": "Smart MCP Router (/mcp/$smart)",
        "url": env_url("JARVIS_FLEET_MCPHUB_URL", "http://mcphub:3000/health"),
        "ok_codes": (200,),
        "external_url": env_url("JARVIS_FLEET_MCPHUB_PUBLIC_URL"),
    },
    {
        "id": "home-assistant",
        "label": "Home Assistant",
        "role": "Smart Home & ha-hermes-agent",
        "url": env_url("JARVIS_FLEET_HA_URL", "http://homeassistant.local:8123/api/"),
        "ok_codes": (200, 401),
        "external_url": env_url("JARVIS_FLEET_HA_PUBLIC_URL"),
    },
)

router.include_router(fleet_agy_router)
router.include_router(finance_router)
router.include_router(games_shop_router)
router.include_router(news_memory_router)


@router.get("/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "plugin": "jarvis-fleet", "version": "0.2.0"}


@router.get("/overview")
async def overview() -> dict[str, Any]:
    results = await probe_services(DEFAULT_SERVICES)
    up = sum(1 for item in results if item["ok"])
    return {
        "ts": int(time.time()),
        "services": results,
        "summary": {
            "up": up,
            "total": len(results),
            "all_ok": up == len(results),
        },
        "architecture": [
            {"prio": "1", "layer": "Hermes Webapp", "scope": "Chat, Sessions, Cron, Skills, Config, Logs, OIDC"},
            {
                "prio": "1.1",
                "layer": "FaserF/hermes-plugins",
                "scope": "Unified Webapp & Desktop plugins + plugin_api.py",
            },
            {"prio": "2", "layer": "Hermes Desktop", "scope": 'Multi-machine, device="user", cua-driver, same plugins'},
            {"prio": "3", "layer": "HA Android App", "scope": "Primary mobile dashboard & quick controls"},
            {
                "prio": "4",
                "layer": "FaserF/ha-hermes-agent",
                "scope": "HA entities, automations, TV screensaver & panel",
            },
            {
                "prio": "5",
                "layer": "FaserF/Jarvis",
                "scope": "Headless webhooks, media/RPC, Phone Link & domain scripts",
            },
        ],
    }
