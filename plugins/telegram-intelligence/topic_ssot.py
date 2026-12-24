"""Canonical 10-topic SSoT loaded strictly from environment or YAML config."""

from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml
from faserf_ai_core.topics import load_topic_thread_map

logger = logging.getLogger("hermes.plugins.telegram_intelligence.topics")

try:
    from faserf_ai_core.topics import CANONICAL_TOPICS as _CORE_TOPICS  # type: ignore[attr-defined]
except ImportError:
    _CORE_TOPICS = {}


@dataclass(frozen=True, slots=True)
class TopicMeta:
    """Canonical metadata for one Telegram forum topic."""

    slug: str
    title: str
    badge: str
    agent_key: str


CANONICAL_TOPIC_LIST: tuple[TopicMeta, ...] = (
    TopicMeta("infra", "Infra & Ops", "\U0001f6e1\ufe0f Infra", "infra-ops"),
    TopicMeta("code", "Code & Architecture", "\U0001f4bb Code", "code-architect"),
    TopicMeta("smarthome", "Smart Home & Media", "\U0001f3e0 Smart Home", "smarthome-media"),
    TopicMeta("comms", "Comms & Office", "\U0001f4ec Comms & Office", "comms-office"),
    TopicMeta("qa", "QA & Inspection", "\U0001f50d QA", "qa-inspector"),
    TopicMeta("finance", "Finance, Contracts & Shopping", "\U0001f4b6 Finance", "finance-legal"),
    TopicMeta("devices", "Devices & Gaming PC", "\U0001f3ae Devices", "devices-worker"),
    TopicMeta("commute", "Health, Commute & Weather", "\U0001f686 Mobility & Wetter", "health-mobility"),
    TopicMeta("janitor", "Janitor & Self-Healing", "\U0001f9f9 Janitor", "janitor-sre"),
    TopicMeta("assistant", "Assistenz & Diverses", "\u2728 Assistenz", "assistant-general"),
)

CANONICAL_TOPICS: dict[str, TopicMeta] = {t.slug: t for t in CANONICAL_TOPIC_LIST}

_TOPIC_KEYWORDS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("janitor", re.compile(r"(?i)\b(selbstverbesserungs[- ]review|skill[- ]patch|janitor|auto[- ]?heal|self[- ]?heal)\b")),
    ("qa", re.compile(r"(?i)\b(qa|playwright|e2e|inspection|audit|pytest|coverage|regression|lint)\b")),
    ("code", re.compile(r"(?i)\b(github|pull request|pr\s*#|commit|branch|ci[- ]?webhook|workflow|build failed|compile|deploy action)\b")),
    ("infra", re.compile(r"(?i)\b(docker|komodo|container|server|cpu|ram|disk|nvme|backup|postgres|redis|tailscale|nginx|ssl|uptime|omniroute|agx)\b")),
    ("smarthome", re.compile(r"(?i)\b(home assistant|licht|lampe|heizung|thermostat|rollladen|staubsauger|media|tv|spotify|jellyfin|pv|solar|wallbox|klima)\b")),
    ("commute", re.compile(r"(?i)\b(wetter|regen|sturm|dwd|pendel|s6|sbahn|s-bahn|zug|versp[äa]tung|stau|verkehr|gesundheit|schlaf|schritte)\b")),
    ("finance", re.compile(r"(?i)\b(rechnung|vertrag|steuer|bank|konto|depot|etf|aktie|zahlung|einkauf|angebot|abo|k[üu]ndig)\b")),
    ("devices", re.compile(r"(?i)\b(gaming[- ]pc|notebook|laptop|gpu|rtx|windows|android|tablet|handy|akku|batterie|steam|wol|wake[- ]on[- ]lan)\b")),
    ("comms", re.compile(r"(?i)\b(e-?mail|mail|kalender|termin|brief|nachricht|anruf|whatsapp|meeting|office|post)\b")),
)


def _load_yaml_topic_map(config_path: str | Path | None) -> dict[str, int]:
    """Load optional topic_slug -> thread_id mapping from YAML config."""
    candidate = config_path or os.getenv("HERMES_TOPIC_CONFIG_YAML")
    if not candidate:
        return {}
    path = Path(candidate)
    if not path.is_file():
        return {}
    try:
        raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError) as exc:
        logger.warning("Failed to read topic YAML %s: %s", path, exc)
        return {}
    topics_section = raw.get("topics") if isinstance(raw, dict) else None
    if not isinstance(topics_section, dict):
        return {}
    result: dict[str, int] = {}
    for key, val in topics_section.items():
        slug = str(key).strip().lower()
        if slug not in CANONICAL_TOPICS:
            continue
        raw_id = val.get("thread_id") if isinstance(val, dict) else val
        if raw_id is None or raw_id == "":
            continue
        try:
            result[slug] = int(raw_id)
        except (TypeError, ValueError):
            logger.warning("Ignoring non-integer thread_id for topic %s", slug)
    return result


def get_topic_thread_map(
    *,
    env_json: str | None = None,
    config_path: str | Path | None = None,
) -> dict[str, int]:
    """Resolve topic -> thread_id strictly from env JSON or YAML config."""
    merged: dict[str, int] = _load_yaml_topic_map(config_path)

    if env_json is not None:
        try:
            parsed: Any = json.loads(env_json) if env_json.strip() else {}
        except json.JSONDecodeError as exc:
            logger.warning("Invalid HERMES_TOPIC_IDS_JSON payload: %s", exc)
            parsed = {}
        if isinstance(parsed, dict):
            for key, val in parsed.items():
                slug = str(key).strip().lower()
                if slug in CANONICAL_TOPICS and val not in (None, ""):
                    try:
                        merged[slug] = int(val)
                    except (TypeError, ValueError):
                        logger.warning("Ignoring non-integer thread_id for topic %s", slug)
    else:
        try:
            core_map = load_topic_thread_map()
            for key, val in (core_map or {}).items():
                slug = str(key).strip().lower()
                if slug in CANONICAL_TOPICS and val not in (None, ""):
                    merged[slug] = int(val)
        except Exception as exc:
            logger.warning("faserf_ai_core load_topic_thread_map failed: %s", exc)
    return merged


def get_topic_meta(slug: str) -> TopicMeta:
    """Return ``TopicMeta`` for a slug, defaulting to ``assistant``."""
    return CANONICAL_TOPICS.get((slug or "").strip().lower(), CANONICAL_TOPICS["assistant"])


def classify_topic_from_text(text: str) -> str:
    """Classify free-form text into one of the 10 canonical topic slugs."""
    sample = (text or "").strip()
    if not sample:
        return "assistant"
    for slug, pattern in _TOPIC_KEYWORDS:
        if pattern.search(sample):
            return slug
    return "assistant"


def resolve_topic_slug(text: str, explicit_topic: str | None = None) -> str:
    """Prefer a valid explicit topic slug; otherwise classify from text."""
    candidate = (explicit_topic or "").strip().lower()
    if candidate in CANONICAL_TOPICS:
        return candidate
    aliases = {"ops": "infra", "ci": "code", "dev": "code", "home": "smarthome", "mail": "comms", "mobility": "commute", "weather": "commute", "general": "assistant"}
    if candidate in aliases:
        return aliases[candidate]
    return classify_topic_from_text(text)


def resolve_topic_thread_id(
    slug: str,
    *,
    env_json: str | None = None,
    config_path: str | Path | None = None,
) -> int | None:
    """Return the configured integer thread_id for ``slug``, or ``None`` if unbound."""
    mapping = get_topic_thread_map(env_json=env_json, config_path=config_path)
    return mapping.get(resolve_topic_slug("", explicit_topic=slug))


__all__ = [
    "CANONICAL_TOPICS",
    "CANONICAL_TOPIC_LIST",
    "TopicMeta",
    "classify_topic_from_text",
    "get_topic_meta",
    "get_topic_thread_map",
    "resolve_topic_slug",
    "resolve_topic_thread_id",
]
