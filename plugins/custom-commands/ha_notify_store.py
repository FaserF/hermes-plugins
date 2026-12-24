"""SQLite dedup/tag store, HA media fetcher, and Hub exec proxy helpers for HA Telegram bridge."""

from __future__ import annotations

import hashlib
import logging
import os
import re
import sqlite3
import time
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

logger = logging.getLogger("hermes.plugins.ha_notify_helpers")

DEFAULT_TAGS_DB_PATH = "/opt/data/state/ha_telegram_tags.db"
TAG_TTL_SECONDS = 86400.0


def _open_tags_db(db_path: str | None = None) -> sqlite3.Connection:
    path = db_path or os.getenv("HA_TELEGRAM_TAGS_DB", DEFAULT_TAGS_DB_PATH)
    parent = os.path.dirname(path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10.0)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ha_telegram_tags (
            chat_id TEXT NOT NULL,
            tag TEXT NOT NULL,
            message_id INTEGER NOT NULL,
            thread_id TEXT NOT NULL DEFAULT '',
            updated_at REAL NOT NULL,
            PRIMARY KEY (chat_id, tag)
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ha_notify_dedup (
            dedup_key TEXT PRIMARY KEY,
            last_sent_at REAL NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS ha_notify_rate_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chat_id TEXT NOT NULL,
            thread_id TEXT NOT NULL DEFAULT '',
            sent_at REAL NOT NULL
        )
        """
    )
    return conn


_HTML_STRIP_RE = re.compile(r"<[^>]+>")
_TIME_STRIP_RE = re.compile(r"\b\d{1,2}:\d{2}(?::\d{2})?\b")
_WS_COLLAPSE_RE = re.compile(r"\s+")


def is_quiet_hours_now(
    start_hour: int = 23,
    end_hour: int = 7,
    tz_name: str = "Europe/Berlin",
    now_dt: datetime | None = None,
) -> bool:
    """Return True during local quiet hours (default 23:00-07:00 Europe/Berlin)."""
    try:
        tz: Any = ZoneInfo(tz_name)
    except Exception:
        tz = UTC
    cur = now_dt.astimezone(tz) if now_dt is not None else datetime.now(tz)
    hr = cur.hour
    if start_hour > end_hour:
        return hr >= start_hour or hr < end_hour
    return start_hour <= hr < end_hour


def check_content_hash_dedup(
    chat_id: str | int,
    thread_id: str | int | None,
    title: str,
    message: str,
    cooldown_minutes: float = 15.0,
    db_path: str | None = None,
) -> bool:
    """Return True if an equivalent normalized message was sent within ``cooldown_minutes``."""
    raw = f"{title or ''}\n{message or ''}"
    norm = _HTML_STRIP_RE.sub(" ", raw)
    norm = _TIME_STRIP_RE.sub("", norm)
    norm = _WS_COLLAPSE_RE.sub(" ", norm).strip().lower()
    if not norm:
        return False
    digest = hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]
    key = f"chash:{chat_id}:{thread_id or ''}:{digest}"
    return check_and_record_dedup(key, cooldown_minutes, db_path=db_path)


def check_burst_limit(
    chat_id: str | int,
    thread_id: str | int | None,
    max_count: int = 5,
    window_seconds: float = 600.0,
    db_path: str | None = None,
) -> bool:
    """Return True if ``(chat_id, thread_id)`` exceeded ``max_count`` sends in ``window_seconds``."""
    if max_count <= 0 or window_seconds <= 0:
        return False
    cid = str(chat_id or "").strip()
    tid = str(thread_id or "").strip()
    now = time.time()
    cutoff = now - float(window_seconds)
    try:
        with _open_tags_db(db_path) as conn:
            conn.execute("DELETE FROM ha_notify_rate_events WHERE sent_at < ?", (now - 86400.0,))
            row = conn.execute(
                "SELECT COUNT(*) FROM ha_notify_rate_events WHERE chat_id = ? AND thread_id = ? AND sent_at >= ?",
                (cid, tid, cutoff),
            ).fetchone()
            cnt = int(row[0]) if row else 0
            if cnt >= int(max_count):
                return True
            conn.execute(
                "INSERT INTO ha_notify_rate_events (chat_id, thread_id, sent_at) VALUES (?, ?, ?)",
                (cid, tid, now),
            )
            return False
    except (sqlite3.Error, OSError) as exc:
        logger.warning("Burst limit DB failed for (%s, %s): %s", cid, tid, exc)
        return False


def check_and_record_dedup(
    dedup_key: str,
    cooldown_minutes: float,
    db_path: str | None = None,
) -> bool:
    """Return True if ``dedup_key`` was sent within ``cooldown_minutes`` (persistent SQLite)."""
    clean_key = str(dedup_key or "").strip()
    if not clean_key or cooldown_minutes <= 0:
        return False
    now = time.time()
    cutoff = now - (cooldown_minutes * 60.0)
    stale_before = now - 86400.0
    try:
        with _open_tags_db(db_path) as conn:
            conn.execute("DELETE FROM ha_notify_dedup WHERE last_sent_at < ?", (stale_before,))
            row = conn.execute(
                "SELECT last_sent_at FROM ha_notify_dedup WHERE dedup_key = ?",
                (clean_key,),
            ).fetchone()
            if row and float(row[0]) > cutoff:
                return True
            conn.execute(
                """
                INSERT INTO ha_notify_dedup (dedup_key, last_sent_at)
                VALUES (?, ?)
                ON CONFLICT(dedup_key) DO UPDATE SET last_sent_at = excluded.last_sent_at
                """,
                (clean_key, now),
            )
            return False
    except (sqlite3.Error, OSError) as exc:
        logger.warning("Dedup DB failed for %s: %s", clean_key, exc)
        return False


def get_tag_message(
    chat_id: str | int,
    tag: str,
    db_path: str | None = None,
    ttl_seconds: float = TAG_TTL_SECONDS,
) -> int | None:
    """Return existing Telegram ``message_id`` for ``(chat_id, tag)`` if fresher than TTL."""
    clean_tag = str(tag or "").strip()
    clean_chat = str(chat_id or "").strip()
    if not clean_tag or not clean_chat:
        return None
    cutoff = time.time() - ttl_seconds
    try:
        with _open_tags_db(db_path) as conn:
            conn.execute("DELETE FROM ha_telegram_tags WHERE updated_at < ?", (cutoff,))
            row = conn.execute(
                "SELECT message_id FROM ha_telegram_tags WHERE chat_id = ? AND tag = ? AND updated_at >= ?",
                (clean_chat, clean_tag, cutoff),
            ).fetchone()
            return int(row[0]) if row else None
    except (sqlite3.Error, OSError) as exc:
        logger.warning("Tag DB lookup failed for (%s, %s): %s", clean_chat, clean_tag, exc)
        return None


def save_tag_message(
    chat_id: str | int,
    tag: str,
    message_id: int,
    thread_id: str | int | None = None,
    db_path: str | None = None,
) -> None:
    """Upsert ``(chat_id, tag) -> message_id`` in SQLite tag store."""
    clean_tag = str(tag or "").strip()
    clean_chat = str(chat_id or "").strip()
    if not clean_tag or not clean_chat or not message_id:
        return
    try:
        with _open_tags_db(db_path) as conn:
            conn.execute(
                """
                INSERT INTO ha_telegram_tags (chat_id, tag, message_id, thread_id, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(chat_id, tag) DO UPDATE SET
                    message_id = excluded.message_id,
                    thread_id = excluded.thread_id,
                    updated_at = excluded.updated_at
                """,
                (clean_chat, clean_tag, int(message_id), str(thread_id or ""), time.time()),
            )
    except (sqlite3.Error, OSError) as exc:
        logger.warning("Tag DB save failed for (%s, %s): %s", clean_chat, clean_tag, exc)


def clear_tag_message(chat_id: str | int, tag: str, db_path: str | None = None) -> None:
    """Remove a stale ``(chat_id, tag)`` entry from SQLite tag store."""
    clean_tag = str(tag or "").strip()
    clean_chat = str(chat_id or "").strip()
    if not clean_tag or not clean_chat:
        return
    try:
        with _open_tags_db(db_path) as conn:
            conn.execute(
                "DELETE FROM ha_telegram_tags WHERE chat_id = ? AND tag = ?",
                (clean_chat, clean_tag),
            )
    except (sqlite3.Error, OSError) as exc:
        logger.debug("Tag DB clear failed for (%s, %s): %s", clean_chat, clean_tag, exc)


async def proxy_ha_exec_request(
    request: Any,
    hub_urls: tuple[str, ...] = ("http://jarvis-hub:8090", "http://127.0.0.1:8090"),
) -> Any:
    """Transparently proxy /api/ha/exec* on :8642 to Jarvis Hub (:8090) eliminating HTTP 404."""
    try:
        import aiohttp
        from aiohttp import web
    except ImportError:
        return None
    raw_body = await request.read()
    headers = {}
    if auth_hdr := request.headers.get("Authorization"):
        headers["Authorization"] = auth_hdr
    if ct_hdr := request.headers.get("Content-Type"):
        headers["Content-Type"] = ct_hdr
    qs = f"?{request.query_string}" if request.query_string else ""
    rel_path = f"{request.path}{qs}"
    for base in hub_urls:
        try:
            async with aiohttp.ClientSession() as session:
                async with session.request(
                    request.method,
                    f"{base}{rel_path}",
                    data=raw_body if raw_body else None,
                    headers=headers,
                    timeout=aiohttp.ClientTimeout(total=310.0),
                ) as resp:
                    resp_bytes = await resp.read()
                    ctype = resp.headers.get("Content-Type", "application/json").split(";")[0]
                    return web.Response(body=resp_bytes, status=resp.status, content_type=ctype)
        except Exception as exc:
            logger.warning("ha_exec proxy to %s%s failed: %s", base, rel_path, exc)
    return web.json_response({"error": "jarvis_hub_unreachable"}, status=502)


async def fetch_ha_media_bytes_from_urls(
    ha_path: str,
    candidate_urls: list[str],
    ha_token: str,
    timeout: float = 12.0,
) -> tuple[bytes, str] | None:
    """Fetch camera proxy or /local media bytes from Home Assistant using Bearer HASS_TOKEN."""
    try:
        import aiohttp
    except ImportError:
        return None
    if not ha_path or not ha_path.startswith("/") or ".." in ha_path:
        return None
    headers = {"Authorization": f"Bearer {ha_token}"} if ha_token else {}
    for base_url in candidate_urls:
        try:
            async with aiohttp.ClientSession() as session:
                async with session.get(
                    f"{base_url}{ha_path}",
                    headers=headers,
                    timeout=aiohttp.ClientTimeout(total=timeout),
                ) as resp:
                    if resp.status == 200:
                        ctype = resp.headers.get("Content-Type", "image/jpeg").split(";")[0].strip()
                        return await resp.read(), ctype
        except Exception as exc:
            logger.warning("Failed fetching HA media %s from %s: %s", ha_path, base_url, exc)
    return None
