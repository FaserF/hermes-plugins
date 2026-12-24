"""Hermes PluginManager entrypoint for the jarvis-fleet UI/dashboard plugin."""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger("hermes.plugins.jarvis_fleet")


def register(ctx: Any) -> None:
    """Register jarvis-fleet cleanly (UI/dashboard plugin; no tools or hooks)."""
    logger.info("jarvis-fleet plugin registered (dashboard=enabled, ctx=%s)", type(ctx).__name__)


__all__ = ["register"]
