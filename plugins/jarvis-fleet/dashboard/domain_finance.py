"""Finance & portfolio summary endpoint migrated from Jarvis Hub."""

from __future__ import annotations

import asyncio
import time
from typing import Any

from domain_common import env_url, fetch_json, hub_api_headers
from fastapi import APIRouter

router = APIRouter(prefix="/finance", tags=["finance"])

FINANCE_METRICS: tuple[str, ...] = (
    "aggregated_net_worth",
    "total_cash",
    "aggregated_depot",
    "etfs_total",
    "stocks_total",
    "crypto_total",
    "income_30d",
    "expenses_30d",
    "net_cashflow_30d",
    "savings_rate_30d",
)


@router.get("/summary")
async def finance_summary() -> dict[str, Any]:
    """Return read-only wealth/cashflow summary proxied from the configured Hub backend."""
    hub_base = env_url("JARVIS_FLEET_HUB_BASE_URL")
    if not hub_base:
        return {
            "ts": int(time.time()),
            "configured": False,
            "ok": False,
            "metrics": list(FINANCE_METRICS),
            "summary": None,
            "error": "Set JARVIS_FLEET_HUB_BASE_URL to enable finance summary polling.",
        }

    res = await asyncio.to_thread(fetch_json, f"{hub_base}/api/finance/summary", headers=hub_api_headers())
    return {
        "ts": int(time.time()),
        "configured": True,
        "ok": res["ok"],
        "status_code": res.get("status_code"),
        "latency_ms": res.get("latency_ms"),
        "metrics": list(FINANCE_METRICS),
        "summary": res.get("data"),
        "error": res.get("error"),
    }
