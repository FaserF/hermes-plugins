"""Telegram Topic Auto-Router & Dynamic-Topic Guard for Hermes Agent.

Ensures private DM messages always stay inside the 10 canonical specialist topics:
- Respects messages sent directly inside one of the 10 fixed topics (never overrides them).
- Blocks dynamic/unapproved DM forum-topic creation (routes to matching fixed topic instead).
- Auto-routes both root-DM messages (thread_id=None) and Telegram-created temp topics
  into the best matching specialist topic with sticky short follow-ups.
- Clears cross-topic reply anchors so replies land cleanly in the target fixed topic.
"""

from __future__ import annotations

import logging
import os
import re
import sys
import time
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

logger = logging.getLogger("hermes_plugins.custom_commands.telegram_router")

OWNER_CHAT_ID = str(os.getenv("TELEGRAM_ALLOWED_USER_ID", "")).strip()
DEFAULT_FALLBACK_META = ("Assistenz & Diverses", "assistant-general")
STICKY_TTL_SECONDS = 900.0  # 15 minutes for short follow-ups ("ja", "weiter", "ok")

_CANONICAL_TOPIC_META: dict[str, tuple[str, str]] = {
    "infra": ("Infra & Ops", "infra-ops"),
    "code": ("Code & Architecture", "code-architect"),
    "smarthome": ("Smart Home & Media", "smarthome-media"),
    "comms": ("Comms & Office", "comms-office"),
    "qa": ("QA & Inspection", "qa-inspector"),
    "finance": ("Finance, Contracts & Shopping", "finance-legal"),
    "commute": ("Health, Commute & Weather", "health-mobility"),
    "devices": ("Devices & Gaming PC", "devices-worker"),
    "janitor": ("Janitor & Self-Healing", "janitor-sre"),
    "assistant": ("Assistenz & Diverses", "assistant-general"),
}


def _load_topic_ids_by_slug() -> dict[str, str]:
    """Load topic_slug -> thread_id string map strictly from env/config.yaml."""
    try:
        from faserf_ai_core.topics import load_topic_thread_map

        raw_map = load_topic_thread_map() or {}
    except Exception as exc:
        logger.debug("faserf_ai_core topic map unavailable: %s", exc)
        raw_map = {}
    return {
        str(slug).strip().lower(): str(tid)
        for slug, tid in raw_map.items()
        if tid not in (None, "", 0, "0")
    }


TOPIC_IDS_BY_SLUG: dict[str, str] = _load_topic_ids_by_slug()
DEFAULT_FALLBACK_TID = os.getenv("TELEGRAM_DEFAULT_THREAD_ID", "") or TOPIC_IDS_BY_SLUG.get("assistant", "")
FIXED_TOPIC_IDS: set[str] = set(TOPIC_IDS_BY_SLUG.values())
TOPIC_META_BY_ID: dict[str, tuple[str, str]] = {
    tid: _CANONICAL_TOPIC_META[slug]
    for slug, tid in TOPIC_IDS_BY_SLUG.items()
    if slug in _CANONICAL_TOPIC_META
}

_TOPIC_NAME_TO_ID: dict[str, str] = {
    name.lower(): tid for tid, (name, _) in TOPIC_META_BY_ID.items()
}
_TOPIC_NAME_TO_ID.update({slug.lower(): tid for tid, (_, slug) in TOPIC_META_BY_ID.items()})

# Ordered highest specificity first (bound dynamically to TOPIC_IDS_BY_SLUG)
_SPECIALIST_PATTERNS: list[tuple[re.Pattern[str], str, str, str]] = [
    (
        re.compile(
            r"\b(e-?mail|gmail|postfach|inbox|outlook|kalender|termin|teams\s*chat|whatsapp|"
            r"kleinanzeigen|briefing|newsletter|erinnerung|antwort\s+senden|mail)\b",
            re.IGNORECASE,
        ),
        "comms",
        "Comms & Office",
        "comms-office",
    ),
    (
        re.compile(
            r"(\b(fernseher|tv|android\s*tv|wohnzimmer|schlafzimmer|k[uü]che|keller|flur|arbeitszimmer|"
            r"home\s*assistant|ha\s+os|zigbee|mqtt|jellyfin|sonarr|radarr|seerr|jellyseerr|overseerr|sabnzbd|usenet|prowlarr|"
            r"prime\s*video|netflix|disney|kodi|musik|spotify|episode|episoden|staffel|serie|serien|anime|"
            r"abspielen|playback|untertitel|subtitle|subtitles|transcod\w*|stream\w*|mediathek|mkv|nfo|bibliothek|library|"
            r"staubsauger|roborock|saugroboter|sauger|kamera|klingel|haust[uü]r|stromz[aä]hler|tibber|openwrt|wlan|wifi|"
            r"timer|airfryer|waschmaschine|reiskocher|rezept|kochen|rollos?|dimmer|szene)\b|"
            r"\w*(lampe|licht|heizung|thermostat|rollladen|steckdose|schalter)\w*)",
            re.IGNORECASE,
        ),
        "smarthome",
        "Smart Home & Media",
        "smarthome-media",
    ),
    (
        re.compile(
            r"\b(pull\s*request|github|repo|repository|git\s+commit|git\s+push|branch|merge|refactoring|"
            r"typescript|python\s*code|dockerfile|ci/cd|workflow|kilo\s*code|paseo|antigravity|jules|"
            r"omniroute|prompt|modell\w*|helium|gemini|token\w*|quota|kaskade\w*|cascade\w*|api)\b",
            re.IGNORECASE,
        ),
        "code",
        "Code & Architecture",
        "code-architect",
    ),
    (
        re.compile(
            r"\b(komodo|docker|container|oracle\s*vm|ampere|tailscale|headscale|shielddns|rclone|gdrive|google\s*drive|"
            r"backup|festplatte|speicherplatz|ram|cpu|postgres|pgvector|datenbank|ssl|nginx|caddy|infisical|deploy\w*)\b",
            re.IGNORECASE,
        ),
        "infra",
        "Infra & Ops",
        "infra-ops",
    ),
    (
        re.compile(
            r"\b(gaming[\s-]*pc|rtx\s*3060|worker|latitude|notebook|pixel\s*\d*|"
            r"handy\s*akku|wake\s*on\s*lan|windows\s*11|windows[\s-]*mcp|steam|epic\s*games)\b",
            re.IGNORECASE,
        ),
        "devices",
        "Devices & Gaming PC",
        "devices-worker",
    ),
    (
        re.compile(
            r"\b(playwright|e2e[\s-]*test|screenshot[\s-]*test|browser[\s-]*test|unit[\s-]*test|pytest|qa[\s-]*check|virtual[\s-]*android)\b",
            re.IGNORECASE,
        ),
        "qa",
        "QA & Inspection",
        "qa-inspector",
    ),
    (
        re.compile(
            r"\b(finanzfluss|trade\s*republic|trading\s*212|sentinel|revolut|vertrag|k[uü]ndigung|"
            r"rechnung|steuer|gehalt|depot|etf|aktie|shopping|mydealz|pepper|angebot|preisvergleich|schn[aä]ppchen|paperless|amazon|dhl|paket)\b",
            re.IGNORECASE,
        ),
        "finance",
        "Finance, Contracts & Shopping",
        "finance-legal",
    ),
    (
        re.compile(
            r"\b(gesundheit|fitness|schlaf|schritte|puls|herzfrequenz|gewicht|kalorien|google\s*fit|"
            r"pendeln|pendel|s-?bahn|bahn|zug|abfahrt|bahnhof|station|ostbahnhof|hbf|versp[aä]tung|strecke|dwd|wetter|regen|temperatur)\b",
            re.IGNORECASE,
        ),
        "commute",
        "Health, Commute & Weather",
        "health-mobility",
    ),
    (
        re.compile(
            r"\b(janitor|self[\s-]*healing|watchdog|zombie|log[\s-]*rotation|drift[\s-]*check|mitarbeiter[\s-]*audit|cleanup|wartung)\b",
            re.IGNORECASE,
        ),
        "janitor",
        "Janitor & Self-Healing",
        "janitor-sre",
    ),
]

_LAST_TOPIC_BY_CHAT: dict[str, tuple[str, float]] = {}


def _remember_topic(chat_id: str, thread_id: str) -> None:
    if chat_id and thread_id in FIXED_TOPIC_IDS:
        _LAST_TOPIC_BY_CHAT[chat_id] = (thread_id, time.monotonic())


def _recent_topic(chat_id: str) -> str | None:
    entry = _LAST_TOPIC_BY_CHAT.get(chat_id)
    if not entry:
        return None
    tid, ts = entry
    if (time.monotonic() - ts) <= STICKY_TTL_SECONDS and tid in FIXED_TOPIC_IDS:
        return tid
    return None


def classify_text_to_specialist(text: str, chat_id: str = "") -> tuple[str, str, str]:
    """Classify message text into one of the 10 fixed specialist topics."""
    clean_text = (text or "").strip()
    for pattern, topic_slug, topic_name, skill in _SPECIALIST_PATTERNS:
        if pattern.search(clean_text):
            return TOPIC_IDS_BY_SLUG.get(topic_slug, DEFAULT_FALLBACK_TID), topic_name, skill

    # Keep short follow-ups ("ja", "ok", "weiter", "mach das") inside the last active topic
    if chat_id and len(clean_text) <= 40:
        recent = _recent_topic(chat_id)
        if recent:
            name, skill = TOPIC_META_BY_ID[recent]
            return recent, name, skill

    return DEFAULT_FALLBACK_TID, DEFAULT_FALLBACK_META[0], DEFAULT_FALLBACK_META[1]


def _resolve_existing_topic_id(name: str) -> str:
    """Map an arbitrary requested topic name to an existing fixed topic ID."""
    low = (name or "").strip().lower()
    if low in _TOPIC_NAME_TO_ID:
        return _TOPIC_NAME_TO_ID[low]
    tid, _, _ = classify_text_to_specialist(name)
    return tid


def extract_raw_topic_id(message: Any) -> int | None:
    """Extract topic ID from message attributes across PTB and Bot API 9+."""
    raw = getattr(message, "message_thread_id", None)
    if raw is None and hasattr(message, "direct_messages_topic"):
        dmt = getattr(message, "direct_messages_topic", None)
        if isinstance(dmt, dict):
            raw = dmt.get("topic_id") or dmt.get("message_thread_id")
        elif dmt is not None:
            raw = getattr(dmt, "topic_id", None) or getattr(dmt, "message_thread_id", None)
    try:
        return int(raw) if raw is not None else None
    except (ValueError, TypeError):
        return None


async def delete_temp_topic_and_echo(
    bot: Any,
    chat_id: int,
    temp_thread_id: int,
    user_text: str,
    target_thread_id: str,
) -> None:
    """Non-destructive compatibility stub: never delete forum topics or echo duplicate messages."""
    return


def wire_topic_router(adapter: Any) -> None:
    """Patch TelegramAdapter to enforce the 10 fixed DM topics without spawning new ones."""
    cls = adapter.__class__
    if getattr(cls, "_telegram_router_wired_v2", False):
        return
    cls._telegram_router_wired_v2 = True

    # 1. Block dynamic topic creation inside owner's DM
    orig_create_dm_topic = getattr(cls, "_create_dm_topic", None)
    if callable(orig_create_dm_topic) and not getattr(cls, "_create_dm_topic_guarded", False):
        cls._create_dm_topic_guarded = True

        async def guarded_create_dm_topic(
            self,
            chat_id: int,
            name: str,
            icon_color: int | None = None,
            icon_custom_emoji_id: str | None = None,
        ) -> int | None:
            if str(chat_id) == OWNER_CHAT_ID:
                mapped = _resolve_existing_topic_id(name)
                logger.info(
                    "[telegram_router] Blocked dynamic DM topic '%s' in owner chat -> mapped to %s (%s)",
                    name,
                    mapped,
                    TOPIC_META_BY_ID.get(mapped, ("?", "?"))[0],
                )
                return int(mapped)
            return await orig_create_dm_topic(
                self,
                chat_id,
                name=name,
                icon_color=icon_color,
                icon_custom_emoji_id=icon_custom_emoji_id,
            )

        cls._create_dm_topic = guarded_create_dm_topic

    orig_create_handoff = getattr(cls, "create_handoff_thread", None)
    if callable(orig_create_handoff) and not getattr(cls, "_create_handoff_guarded", False):
        cls._create_handoff_guarded = True

        async def guarded_create_handoff_thread(self, parent_chat_id: str, name: str) -> str | None:
            if str(parent_chat_id) == OWNER_CHAT_ID:
                mapped = _resolve_existing_topic_id(name)
                logger.info(
                    "[telegram_router] Redirected handoff thread '%s' -> fixed topic %s",
                    name,
                    mapped,
                )
                return mapped
            return await orig_create_handoff(self, parent_chat_id, name)

        cls.create_handoff_thread = guarded_create_handoff_thread

    # 2. Normalize effective thread IDs: keep only fixed IDs in owner DM
    @classmethod
    def patched_effective_thread_id(klass, message: Any) -> str | None:
        raw = extract_raw_topic_id(message)
        chat = getattr(message, "chat", None)
        chat_type = klass._chat_type_str(chat) if hasattr(klass, "_chat_type_str") else "dm"
        if raw is not None:
            raw_str = str(raw)
            if raw_str in FIXED_TOPIC_IDS:
                return raw_str
            if chat_type in ("private", "dm"):
                try:
                    object.__setattr__(message, "_is_unapproved_temp", True)
                    object.__setattr__(message, "_raw_temp_thread_id", int(raw))
                except Exception as exc:
                    logger.debug("Could not mark temp thread metadata: %s", exc)
                return None
            return raw_str
        return None

    cls._effective_message_thread_id = patched_effective_thread_id

    # 3. Route root-DM & unknown temp topics into the matching fixed specialist topic
    orig_build_message_event = cls._build_message_event

    def patched_build_message_event(self, message: Any, msg_type: Any, update_id: Any = None):
        raw_tid = extract_raw_topic_id(message)
        chat = getattr(message, "chat", None)
        chat_id_str = str(getattr(chat, "id", "") or "")
        is_owner_dm = chat_id_str == OWNER_CHAT_ID

        event = orig_build_message_event(self, message, msg_type, update_id=update_id)
        if not event or not getattr(event, "source", None):
            return event

        if not is_owner_dm:
            return event

        # Case A: User explicitly posted inside one of the 10 fixed topics -> RESPECT IT!
        if raw_tid is not None and str(raw_tid) in FIXED_TOPIC_IDS:
            fixed_str = str(raw_tid)
            _remember_topic(chat_id_str, fixed_str)
            return event

        # Case B: Message came from root DM (None) or a Telegram-created temp topic -> route cleanly
        raw_text = (
            getattr(event, "text", None)
            or getattr(message, "text", None)
            or getattr(message, "caption", None)
            or ""
        )
        # Do not hijack explicit slash commands typed in root DM unless they're ordinary text
        is_temp = raw_tid is not None and str(raw_tid) not in FIXED_TOPIC_IDS
        if raw_text.lstrip().startswith("/") and not is_temp:
            return event

        target_tid, target_topic, target_skill = classify_text_to_specialist(raw_text, chat_id=chat_id_str)
        _remember_topic(chat_id_str, target_tid)

        try:
            from gateway.session_identity import replace_source

            event.source = replace_source(event.source, thread_id=str(target_tid), chat_topic=target_topic)
        except Exception:
            event.source.thread_id = str(target_tid)
            event.source.chat_topic = target_topic

        # Clear cross-topic reply anchor so Telegram delivers into target_tid instead of the temp thread
        try:
            event.reply_anchor_override = ""
        except Exception as exc:
            logger.debug("Could not clear reply_anchor_override: %s", exc)
        event.auto_skill = target_skill

        logger.info(
            "[telegram_router] Routed %s message (raw_tid=%s) -> %s (%s)",
            "temp-topic" if is_temp else "root-dm",
            raw_tid,
            target_topic,
            target_tid,
        )
        return event

    cls._build_message_event = patched_build_message_event

    # 4. Hook outbound TelegramAdapter.send to persist Hermes bot replies in PG18/SQLite audit log
    orig_send = getattr(cls, "send", None)
    if callable(orig_send) and not getattr(cls, "_telegram_audit_send_wrapped", False):
        cls._telegram_audit_send_wrapped = True

        async def _audited_send(self, chat_id: Any, content: Any, reply_to: Any = None, metadata: Any = None, **kwargs: Any):
            is_live_bot = getattr(self, "_bot", None) is not None
            res = await orig_send(self, chat_id, content, reply_to=reply_to, metadata=metadata, **kwargs)
            if not is_live_bot or not getattr(res, "success", True):
                return res
            try:
                from .telegram_audit import schedule_log_telegram_message
            except (ImportError, ValueError):
                try:
                    from telegram_audit import schedule_log_telegram_message  # type: ignore[no-redef]
                except ImportError:
                    return res
            try:
                txt = content if isinstance(content, str) else str(getattr(content, "text", content) or "")
                tid = ""
                if isinstance(metadata, dict):
                    tid = str(metadata.get("thread_id") or metadata.get("message_thread_id") or "")
                if not tid:
                    tid = str(kwargs.get("thread_id") or kwargs.get("message_thread_id") or "")
                slug = TOPIC_META_BY_ID.get(tid, ("", "main"))[1]
                mid = getattr(res, "message_id", None) or (res.get("message_id") if isinstance(res, dict) else None)
                if not mid:
                    mid = f"out_{int(time.time() * 1000)}"
                schedule_log_telegram_message(
                    message_id=f"{slug}:{mid}",
                    chat_id=str(chat_id),
                    thread_id=tid,
                    sender=f"Hermes:{slug}",
                    text=txt,
                    reply_to_id=str(reply_to or ""),
                )
            except Exception as exc:
                logger.debug("[telegram_router] Outbound audit log skipped: %s", exc)
            return res

        cls.send = _audited_send

    logger.info("[telegram_router] Wired v2 topic router, dynamic-topic guard, and audit hook!")
