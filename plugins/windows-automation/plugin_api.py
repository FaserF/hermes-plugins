"""FastAPI dashboard routes for the `windows-automation` Hermes plugin."""

from __future__ import annotations

import asyncio
import time
from typing import Any

from engine import WindowsAutomationEngine
from fastapi import APIRouter
from permissions_inspector import WindowsPermissionsInspector
from pydantic import BaseModel

router = APIRouter()
_engine = WindowsAutomationEngine()
_inspector = WindowsPermissionsInspector()


class ToggleRuleBody(BaseModel):
    rule_id: str
    enabled: bool | None = None


class RunRuleBody(BaseModel):
    rule_id: str
    extra_data: dict[str, Any] | None = None


@router.get("/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "plugin": "windows-automation", "version": "0.1.0"}


@router.get("/rules")
async def list_rules() -> dict[str, Any]:
    return {
        "ts": int(time.time()),
        "rules": _engine.rules,
        "count": len(_engine.rules),
        "muted": _engine.is_currently_muted,
    }


@router.post("/rules/toggle")
async def toggle_rule(body: ToggleRuleBody) -> dict[str, Any]:
    updated = await asyncio.to_thread(_engine.toggle_rule, body.rule_id, body.enabled)
    if updated is None:
        return {"ok": False, "error": "rule_not_found", "rule_id": body.rule_id}
    return {"ok": True, "rule": updated}


@router.post("/rules/run")
async def run_rule(body: RunRuleBody) -> dict[str, Any]:
    return await asyncio.to_thread(_engine.run_rule, body.rule_id, body.extra_data)


@router.get("/permissions")
async def permissions() -> dict[str, Any]:
    return await asyncio.to_thread(_inspector.inspect)
