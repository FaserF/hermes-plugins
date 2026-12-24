"""Hermes PluginManager entrypoint for the jarvis-fleet UI/dashboard & Sanfter Cut jobs."""

from __future__ import annotations

import logging
from typing import Any

from .sanfter_cut_jobs import (
    SANFTER_CUT_JOBS,
    build_sanfter_cut_manifest,
    get_sanfter_cut_job,
    get_sanfter_cut_jobs,
    register_sanfter_cut_jobs,
)

logger = logging.getLogger("hermes.plugins.jarvis_fleet")


def register(ctx: Any) -> None:
    """Register jarvis-fleet dashboard and Wave 2C Sanfter Cut job definitions."""
    register_sanfter_cut_jobs(ctx)
    logger.info(
        "jarvis-fleet plugin registered (dashboard=enabled, sanfter_cut_jobs=%d, ctx=%s)",
        len(SANFTER_CUT_JOBS),
        type(ctx).__name__,
    )


__all__ = [
    "SANFTER_CUT_JOBS",
    "build_sanfter_cut_manifest",
    "get_sanfter_cut_job",
    "get_sanfter_cut_jobs",
    "register",
    "register_sanfter_cut_jobs",
]
