"""Formatting, alias resolution, 2-tier auth, and SQLite tag store helpers for HA Telegram bridge."""

from __future__ import annotations

import html
import importlib
import importlib.util
import json
import logging
import os
import re
import sys
from pathlib import Path
from typing import Any

logger = logging.getLogger("hermes.plugins.ha_notify_helpers")


def _load_store_module() -> Any:
    if __package__:
        try:
            return importlib.import_module(".ha_notify_store", __package__)
        except (ImportError, ValueError) as exc:
            logger.debug("Relative import of ha_notify_store unavailable: %s", exc)
    here = Path(__file__).resolve().parent
    mod_name = f"_ha_notify_store_{here.name}"
    existing = sys.modules.get(mod_name)
    if existing is not None:
        return existing
    path = here / "ha_notify_store.py"
    spec = importlib.util.spec_from_file_location(mod_name, str(path))
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load sibling module {path}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    try:
        spec.loader.exec_module(mod)
    except Exception:
        sys.modules.pop(mod_name, None)
        raise
    return mod


_store = _load_store_module()

DEFAULT_OWNER_ID = os.getenv("TELEGRAM_ALLOWED_USER_ID", "").strip()
DEFAULT_SMARTHOME_THREAD_ID = int(os.getenv("TELEGRAM_SMARTHOME_THREAD_ID", "0") or "0")
DEFAULT_CHAT_MAP_PATH = "/opt/data/state/ha_chat_map.json"
DEFAULT_TAGS_DB_PATH = _store.DEFAULT_TAGS_DB_PATH
TAG_TTL_SECONDS = _store.TAG_TTL_SECONDS

_open_tags_db = _store._open_tags_db
check_and_record_dedup = _store.check_and_record_dedup
check_content_hash_dedup = _store.check_content_hash_dedup
check_burst_limit = _store.check_burst_limit
is_quiet_hours_now = _store.is_quiet_hours_now
get_tag_message = _store.get_tag_message
save_tag_message = _store.save_tag_message
clear_tag_message = _store.clear_tag_message
proxy_ha_exec_request = _store.proxy_ha_exec_request
fetch_ha_media_bytes_from_urls = _store.fetch_ha_media_bytes_from_urls

TOPIC_ALIAS_MAP: dict[str, int] = {
    "smarthome": 0,
    "media": 0,
    "commute": 0,
    "health": 0,
    "devices": 0,
    "finance": 0,
    "infra": 0,
    "comms": 0,
    "office": 0,
    "qa": 0,
    "code": 0,
    "janitor": 0,
    "general": 0,
    "assistenz": 0,
}

_HTML_TAG_RE = re.compile(
    r"<(?:b|i|u|s|code|pre|blockquote|tg-spoiler)(?:\s[^>]*)?>|<a\s+href=",
    re.IGNORECASE,
)
_CODE_SPAN_SPLIT_RE = re.compile(r"(```[\s\S]*?```|`[^`\n]+`|\[[^\]]+\]\([^)\s]+\))")
_SNAKE_UNDERSCORE_RE = re.compile(r"(?<=[A-Za-z0-9/])_(?=[A-Za-z0-9/])")
_MD_LINK_RE = re.compile(r"^\[([^\]]+)\]\(([^)\s]+)\)$")


def read_env_file_value(key: str) -> str:
    """Read a single key from Hermes runtime .env files when absent from process env."""
    for path in (os.path.expanduser("~/.hermes/.env"), "/opt/data/.env"):
        if not os.path.isfile(path):
            continue
        try:
            with open(path, encoding="utf-8", errors="ignore") as fh:
                for line in fh:
                    stripped = line.strip()
                    if not stripped or stripped.startswith("#") or "=" not in stripped:
                        continue
                    k, val = stripped.split("=", 1)
                    if k.strip() == key:
                        clean = val.strip()
                        if len(clean) >= 2 and clean[0] == clean[-1] and clean[0] in ("'", '"'):
                            clean = clean[1:-1]
                        return clean
        except OSError as exc:
            logger.debug("Could not read runtime env key %s from %s: %s", key, path, exc)
    return ""


def get_owner_ids() -> set[str]:
    """Return set of owner Telegram user IDs (Tier 1 full admin access)."""
    raw_parts: list[str] = []
    for key in ("TELEGRAM_ALLOWED_USER_ID", "TELEGRAM_ALLOWED_USERS"):
        val = os.getenv(key, "").strip() or read_env_file_value(key).strip()
        if val:
            raw_parts.extend(p.strip() for p in val.split(",") if p.strip())
    owners = {p for p in raw_parts if p.lstrip("-").isdigit()}
    owners.add(DEFAULT_OWNER_ID)
    return owners


def get_primary_owner_id() -> str:
    """Return primary owner DM chat/user ID (from TELEGRAM_ALLOWED_USER_ID env)."""
    for key in ("TELEGRAM_ALLOWED_USER_ID", "TELEGRAM_ALLOWED_USERS"):
        val = os.getenv(key, "").strip() or read_env_file_value(key).strip()
        if val:
            first = next((p.strip() for p in val.split(",") if p.strip().isdigit()), "")
            if first:
                return first
    return DEFAULT_OWNER_ID


def is_owner_user(user_id: str | int | None) -> bool:
    """Return True iff ``user_id`` belongs to a Tier-1 system owner."""
    if user_id is None:
        return False
    return str(user_id).strip() in get_owner_ids()


def load_chat_alias_map(chat_map_path: str | None = None) -> dict[str, str]:
    """Merge chat alias mappings from ``ha_chat_map.json`` and ``HA_TELEGRAM_CHAT_MAP``."""
    merged: dict[str, str] = {}
    file_path = chat_map_path or os.getenv("HA_CHAT_MAP_PATH", DEFAULT_CHAT_MAP_PATH)
    if file_path and os.path.isfile(file_path):
        try:
            with open(file_path, encoding="utf-8") as fh:
                file_data = json.load(fh)
            if isinstance(file_data, dict):
                for k, v in file_data.items():
                    if str(v).strip():
                        merged[str(k).strip().lower()] = str(v).strip()
        except (OSError, ValueError) as exc:
            logger.warning("Failed reading chat map file %s: %s", file_path, exc)

    raw_env = os.getenv("HA_TELEGRAM_CHAT_MAP", "").strip() or read_env_file_value("HA_TELEGRAM_CHAT_MAP").strip()
    if raw_env:
        try:
            env_data = json.loads(raw_env)
            if isinstance(env_data, dict):
                for k, v in env_data.items():
                    if str(v).strip():
                        merged[str(k).strip().lower()] = str(v).strip()
        except ValueError as exc:
            logger.warning("Invalid HA_TELEGRAM_CHAT_MAP JSON: %s", exc)
    return merged


def get_whitelisted_chat_ids(chat_map_path: str | None = None) -> set[str]:
    """Return all numeric Telegram chat/user IDs registered in the HA chat map."""
    alias_map = load_chat_alias_map(chat_map_path)
    allowed = {v for v in alias_map.values() if v.lstrip("-").isdigit()}
    allowed.update(get_owner_ids())
    return allowed


def resolve_chat_target(
    chat_id_raw: str | int | None,
    chat_map_path: str | None = None,
) -> tuple[str | None, bool]:
    """Resolve chat alias/ID to ``(resolved_numeric_chat_id_or_None, is_owner_dm)``."""
    owner_id = get_primary_owner_id()
    if chat_id_raw is None:
        return owner_id, True
    raw_str = str(chat_id_raw).strip()
    if not raw_str or raw_str.lower() in ("dm", "owner", "default", "user:owner"):
        return owner_id, True
    alias_map = load_chat_alias_map(chat_map_path)
    mapped = alias_map.get(raw_str.lower())
    if mapped and mapped.lstrip("-").isdigit():
        return mapped, mapped == owner_id
    if raw_str.lstrip("-").isdigit():
        return raw_str, raw_str == owner_id
    return None, False


def resolve_thread_id(
    raw_thread: Any,
    is_owner_dm: bool,
    group_thread_id: Any = None,
) -> int | None:
    """Resolve Telegram forum ``message_thread_id`` safely (never leaks DM thread_id to external groups)."""
    if not is_owner_dm:
        if group_thread_id is not None and str(group_thread_id).strip().isdigit():
            return int(str(group_thread_id).strip())
        return None
    if raw_thread is not None:
        s_val = str(raw_thread).strip()
        if s_val.isdigit() and int(s_val) > 0:
            return int(s_val)
        mapped = TOPIC_ALIAS_MAP.get(s_val.lower())
        if mapped:
            return mapped
    return DEFAULT_SMARTHOME_THREAD_ID


def contains_html_markup(text: str) -> bool:
    """Return True if ``text`` contains Telegram-supported HTML tags."""
    return bool(text and _HTML_TAG_RE.search(text))


def sanitize_markdown_underscores(text: str) -> str:
    """Escape snake_case and URL underscores outside code spans for Telegram legacy Markdown."""
    if not text or "_" not in text:
        return text
    parts = _CODE_SPAN_SPLIT_RE.split(text)
    out: list[str] = []
    for part in parts:
        if not part:
            continue
        if part.startswith("`"):
            out.append(part)
            continue
        link_match = _MD_LINK_RE.match(part)
        if link_match:
            label, url = link_match.group(1), link_match.group(2)
            out.append(f"[{_SNAKE_UNDERSCORE_RE.sub(r'\\_', label)}]({url})")
            continue
        out.append(_SNAKE_UNDERSCORE_RE.sub(r"\_", part))
    return "".join(out)


escape_markdown_snake_case = sanitize_markdown_underscores


def _starts_with_emoji(text: str) -> bool:
    if not text:
        return False
    code = ord(text[0])
    return code >= 0x1F000 or (0x2600 <= code <= 0x27BF) or text[0] in "⏱⏰ℹ▶◀⬆⬇⭐⚡✅❌⚠"


def prepare_formatted_text(
    message: str,
    title: str = "",
    requested_parse_mode: str | None = "Markdown",
) -> tuple[str, str | None]:
    """Build final Telegram text and effective ``parse_mode`` (HTML auto-detect + Markdown safe)."""
    msg = str(message or "")
    ttl = str(title or "").strip()
    pm_raw = None if requested_parse_mode is None else str(requested_parse_mode).strip()
    if pm_raw in ("", "None", "none", "plain"):
        effective_pm: str | None = None
    elif pm_raw and pm_raw.upper() == "HTML":
        effective_pm = "HTML"
    elif contains_html_markup(msg) or contains_html_markup(ttl):
        effective_pm = "HTML"
    else:
        effective_pm = pm_raw or "Markdown"

    prefix = "" if _starts_with_emoji(ttl) else "🏠 "
    if effective_pm == "HTML":
        if ttl:
            safe_ttl = ttl if contains_html_markup(ttl) else html.escape(ttl)
            return f"{prefix}<b>{safe_ttl}</b>\n\n{msg}", "HTML"
        return msg, "HTML"
    if effective_pm == "Markdown":
        combined = f"{prefix}*{ttl}*\n\n{msg}" if ttl else msg
        return sanitize_markdown_underscores(combined), "Markdown"
    return (f"{prefix}{ttl}\n\n{msg}" if ttl else msg), effective_pm


def _parse_button_token(token: str) -> dict[str, str] | None:
    item = token.strip()
    if not item:
        return None
    if ":" in item:
        text, action = item.split(":", 1)
    elif "|" in item:
        text, action = item.split("|", 1)
    else:
        text, action = item, item
    text, action = text.strip(), action.strip()
    if not text or not action:
        return None
    if action.startswith(("http://", "https://")):
        return {"text": text, "url": action}
    return {"text": text, "callback_data": action}


def build_telegram_inline_keyboard(keyboard_spec: Any) -> Any:
    """Parse HA-style inline keyboard spec into PTB InlineKeyboardMarkup or Bot API dict."""
    if not keyboard_spec:
        return None
    if isinstance(keyboard_spec, dict) and "inline_keyboard" in keyboard_spec:
        return keyboard_spec

    rows_dict: list[list[dict[str, str]]] = []
    if isinstance(keyboard_spec, list) and keyboard_spec and isinstance(keyboard_spec[0], str):
        for row_str in keyboard_spec:
            row_btns = [b for tok in row_str.split(",") if (b := _parse_button_token(tok))]
            if row_btns:
                rows_dict.append(row_btns)
    elif isinstance(keyboard_spec, list):
        for row in keyboard_spec:
            if isinstance(row, list):
                row_btns = []
                for btn in row:
                    if isinstance(btn, str) and (parsed := _parse_button_token(btn)):
                        row_btns.append(parsed)
                    elif isinstance(btn, dict):
                        txt = str(btn.get("text") or "").strip()
                        url = str(btn.get("url") or "").strip()
                        cb = str(btn.get("callback_data") or btn.get("data") or "").strip()
                        if txt and url:
                            row_btns.append({"text": txt, "url": url})
                        elif txt and cb:
                            row_btns.append({"text": txt, "callback_data": cb})
                if row_btns:
                    rows_dict.append(row_btns)
            elif isinstance(row, dict):
                txt = str(row.get("text") or "").strip()
                url = str(row.get("url") or "").strip()
                cb = str(row.get("callback_data") or row.get("data") or "").strip()
                if txt and url:
                    rows_dict.append([{"text": txt, "url": url}])
                elif txt and cb:
                    rows_dict.append([{"text": txt, "callback_data": cb}])

    if not rows_dict:
        return None
    try:
        from telegram import InlineKeyboardButton, InlineKeyboardMarkup

        return InlineKeyboardMarkup([[InlineKeyboardButton(**btn) for btn in r] for r in rows_dict])
    except ImportError:
        return {"inline_keyboard": rows_dict}
