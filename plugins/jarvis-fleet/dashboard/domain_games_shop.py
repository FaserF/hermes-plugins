"""GameSeerr discovery and Digital Shop Studio status endpoints migrated from Jarvis Hub."""

from __future__ import annotations

import asyncio
import os
import time
from typing import Any

from domain_common import env_url, fetch_json, hub_api_headers
from fastapi import APIRouter, Query

router = APIRouter(tags=["games", "shop"])

STEAM_FEATURED_URL = "https://store.steampowered.com/api/featuredcategories?cc=DE&l=english"
ALLOWED_CATEGORIES = frozenset({"top_sellers", "new_releases", "coming_soon", "specials"})


@router.get("/games/discover")
async def games_discover(
    category: str = Query(default="top_sellers", description="Steam featured category"),
    limit: int = Query(default=15, ge=1, le=25),
) -> dict[str, Any]:
    """Browse trending or upcoming games using the public Steam featured categories API."""
    selected = category.strip().lower()
    if selected not in ALLOWED_CATEGORIES:
        selected = "top_sellers"

    res = await asyncio.to_thread(fetch_json, STEAM_FEATURED_URL, timeout_s=5.0)
    if not res["ok"] or not isinstance(res.get("data"), dict):
        return {
            "ts": int(time.time()),
            "ok": False,
            "category": selected,
            "items": [],
            "error": res.get("error") or "upstream_error",
        }

    bucket = res["data"].get(selected) or res["data"].get("top_sellers") or {}
    raw_items = bucket.get("items") if isinstance(bucket, dict) else []
    items: list[dict[str, Any]] = []
    for entry in (raw_items or [])[:limit]:
        if not isinstance(entry, dict):
            continue
        final_price = entry.get("final_price")
        items.append(
            {
                "id": str(entry.get("id", "")),
                "name": entry.get("name", ""),
                "price_eur": round(final_price / 100.0, 2)
                if isinstance(final_price, (int, float)) and final_price > 0
                else None,
                "discount_percent": int(entry.get("discount_percent") or 0),
                "header_image": entry.get("header_image") or entry.get("large_capsule_image") or "",
            }
        )
    return {
        "ts": int(time.time()),
        "ok": True,
        "category": selected,
        "count": len(items),
        "items": items,
    }


@router.get("/shop/status")
async def shop_status() -> dict[str, Any]:
    """Return read-only Digital Shop Studio operational status (no tokens or secrets exposed)."""
    hub_base = env_url("JARVIS_FLEET_HUB_BASE_URL")
    if hub_base:
        res = await asyncio.to_thread(fetch_json, f"{hub_base}/api/shop/status", headers=hub_api_headers())
        return {"ts": int(time.time()), "source": "hub_api", **res}

    return {
        "ts": int(time.time()),
        "source": "env_defaults",
        "ok": True,
        "configured": False,
        "data": {
            "brand": os.getenv("SHOP_BRAND", "Digital Shop Studio"),
            "mode": os.getenv("SHOP_MODE", "dry-run").lower(),
            "has_token": bool(os.getenv("GUMROAD_ACCESS_TOKEN", "").strip()),
        },
        "error": None,
    }
