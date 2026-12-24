"""Shared bounded HTTP probe helpers and env-driven configuration for Jarvis Fleet plugin."""

from __future__ import annotations

import asyncio
import json
import os
import time
import urllib.error
import urllib.request
from typing import Any

PROBE_TIMEOUT_S = float(os.getenv("JARVIS_FLEET_PROBE_TIMEOUT_S", "2.5"))
USER_AGENT = "hermes-plugin-jarvis-fleet/0.2"


def env_url(var_name: str, default: str = "") -> str:
    """Return a trimmed URL from environment without exposing credentials."""
    return os.getenv(var_name, default).strip().rstrip("/")


def probe_http(
    url: str,
    *,
    ok_codes: tuple[int, ...] = (200,),
    timeout_s: float = PROBE_TIMEOUT_S,
) -> dict[str, Any]:
    """Perform a single bounded read-only HTTP GET probe."""
    if not url:
        return {
            "configured": False,
            "ok": False,
            "status_code": None,
            "latency_ms": 0.0,
            "error": "not_configured",
        }
    started = time.monotonic()
    status_code: int | None = None
    error: str | None = None
    try:
        req = urllib.request.Request(url, method="GET", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            status_code = int(resp.getcode())
    except urllib.error.HTTPError as exc:
        status_code = int(exc.code)
        if status_code not in ok_codes:
            error = f"HTTP {status_code}"
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        error = type(exc).__name__
    latency_ms = round((time.monotonic() - started) * 1000.0, 1)
    ok = status_code in ok_codes
    return {
        "configured": True,
        "ok": ok,
        "status_code": status_code,
        "latency_ms": latency_ms,
        "error": None if ok else error,
    }


def fetch_json(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout_s: float = PROBE_TIMEOUT_S,
) -> dict[str, Any]:
    """Fetch a bounded JSON payload from an upstream endpoint, returning status metadata on failure."""
    if not url:
        return {"configured": False, "ok": False, "data": None, "error": "not_configured"}
    started = time.monotonic()
    req_headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    try:
        req = urllib.request.Request(url, method="GET", headers=req_headers)
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            payload = json.loads(body) if body else {}
            return {
                "configured": True,
                "ok": True,
                "status_code": int(resp.getcode()),
                "latency_ms": round((time.monotonic() - started) * 1000.0, 1),
                "data": payload,
                "error": None,
            }
    except urllib.error.HTTPError as exc:
        return {
            "configured": True,
            "ok": False,
            "status_code": int(exc.code),
            "latency_ms": round((time.monotonic() - started) * 1000.0, 1),
            "data": None,
            "error": f"HTTP {exc.code}",
        }
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        return {
            "configured": True,
            "ok": False,
            "status_code": None,
            "latency_ms": round((time.monotonic() - started) * 1000.0, 1),
            "data": None,
            "error": type(exc).__name__,
        }


async def probe_services(services: tuple[dict[str, Any], ...]) -> list[dict[str, Any]]:
    """Probe a tuple of service descriptors concurrently."""

    def _run(svc: dict[str, Any]) -> dict[str, Any]:
        res = probe_http(svc.get("url", ""), ok_codes=svc.get("ok_codes", (200,)))
        return {
            "id": svc["id"],
            "label": svc["label"],
            "role": svc["role"],
            "external_url": svc.get("external_url") or "",
            **res,
        }

    return list(await asyncio.gather(*(asyncio.to_thread(_run, svc) for svc in services)))


def hub_api_headers() -> dict[str, str]:
    """Build optional bearer auth header for upstream Hub summary calls."""
    token = os.getenv("JARVIS_FLEET_HUB_TOKEN", "").strip()
    return {"Authorization": f"Bearer {token}"} if token else {}
