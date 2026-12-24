"""Async Telegram audit logging (PG18 + SQLite), feedback preference learning, and briefing context."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sqlite3
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

logger = logging.getLogger("hermes.plugins.telegram_audit")

DEFAULT_SQLITE_DB = "/opt/data/state/telegram_conversations.db"
DEFAULT_PREFS_PATH = "/opt/data/state/ha_notify_prefs.json"
DEFAULT_BRIEFING_TTL_SEC = 300.0

_PG_POOL: Any = None
_PG_POOL_LOCK: asyncio.Lock | None = None
_PG_RETRY_AFTER: float = 0.0
_BRIEFING_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}
_BG_TASKS: set[asyncio.Task[Any]] = set()


def _prefs_path() -> Path:
    return Path(os.getenv("HA_NOTIFY_PREFS_PATH", DEFAULT_PREFS_PATH))


def _sqlite_path() -> Path:
    return Path(os.getenv("TELEGRAM_CHAT_DB", DEFAULT_SQLITE_DB))


def _pg_dsn_kwargs() -> dict[str, Any] | None:
    pwd = os.getenv("MCPHUB_POSTGRES_PASSWORD", "").strip()
    if not pwd:
        return None
    return {
        "host": os.getenv("POSTGRES_HOST") or os.getenv("MCPHUB_POSTGRES_HOST") or "mcphub-postgres",
        "port": int(os.getenv("POSTGRES_PORT") or os.getenv("MCPHUB_POSTGRES_PORT") or "5432"),
        "user": os.getenv("POSTGRES_USER") or os.getenv("MCPHUB_POSTGRES_USER") or "mcphub",
        "password": pwd,
        "database": os.getenv("POSTGRES_DB") or "hermes_memory",
    }


async def _get_pg_pool() -> Any:
    global _PG_POOL, _PG_POOL_LOCK, _PG_RETRY_AFTER
    if _PG_POOL is not None:
        return _PG_POOL
    if time.monotonic() < _PG_RETRY_AFTER:
        return None
    kwargs = _pg_dsn_kwargs()
    if not kwargs:
        _PG_RETRY_AFTER = time.monotonic() + 60.0
        return None
    if _PG_POOL_LOCK is None:
        _PG_POOL_LOCK = asyncio.Lock()
    async with _PG_POOL_LOCK:
        if _PG_POOL is not None:
            return _PG_POOL
        try:
            import asyncpg  # type: ignore[import-untyped]

            _PG_POOL = await asyncpg.create_pool(min_size=1, max_size=3, timeout=3.0, command_timeout=3.0, **kwargs)
            return _PG_POOL
        except Exception as exc:
            logger.debug("PG18 audit pool unavailable (SQLite fallback active): %s", exc)
            _PG_RETRY_AFTER = time.monotonic() + 60.0
            return None


def _write_sqlite_message_sync(row: tuple[Any, ...]) -> None:
    path = _sqlite_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(path), timeout=5.0) as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA busy_timeout=5000")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS telegram_messages (
                message_id TEXT PRIMARY KEY,
                chat_id TEXT,
                thread_id TEXT,
                sender TEXT,
                date_iso TEXT,
                epoch REAL,
                text TEXT,
                reply_to_id TEXT,
                char_count INTEGER,
                line_count INTEGER,
                ingested_at REAL
            )
            """
        )
        conn.execute(
            """
            INSERT OR REPLACE INTO telegram_messages (
                message_id, chat_id, thread_id, sender, date_iso, epoch,
                text, reply_to_id, char_count, line_count, ingested_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            row,
        )


async def log_telegram_message(
    *,
    message_id: str | int,
    chat_id: str | int,
    sender: str,
    text: str,
    thread_id: str | int | None = None,
    reply_to_id: str | int | None = None,
    epoch: float | None = None,
    source: str = "",
) -> bool:
    """Persist a Telegram message to PG18 ``telegram_messages_log`` and SQLite fallback."""
    clean_text = str(text or "").strip()
    if not clean_text or not str(message_id or "").strip():
        return False
    now = time.time()
    ep = float(epoch) if epoch else now
    dt_iso = datetime.fromtimestamp(ep, tz=UTC).isoformat()
    cid = str(chat_id)
    mid_raw = str(message_id)
    mid = mid_raw if ":" in mid_raw else f"{cid}:{mid_raw}"
    if source:
        mid = f"{source}:{mid}" if not mid.startswith(f"{source}:") else mid
    tid = str(thread_id or "")
    rep = str(reply_to_id or "")
    row = (mid, cid, tid, str(sender), dt_iso, ep, clean_text[:4000], rep, len(clean_text), len(clean_text.splitlines()), now)

    pg_ok = False
    pool = await _get_pg_pool()
    if pool is not None:
        try:
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    INSERT INTO telegram_messages_log (
                        message_id, chat_id, thread_id, sender, date_iso, epoch,
                        text, reply_to_id, char_count, line_count, ingested_at
                    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                    ON CONFLICT (message_id) DO UPDATE SET
                        text = EXCLUDED.text,
                        char_count = EXCLUDED.char_count,
                        line_count = EXCLUDED.line_count,
                        ingested_at = EXCLUDED.ingested_at
                    """,
                    *row,
                )
            pg_ok = True
        except Exception as exc:
            logger.debug("PG18 telegram_messages_log write failed: %s", exc)

    sq_ok = False
    try:
        await asyncio.to_thread(_write_sqlite_message_sync, row)
        sq_ok = True
    except (sqlite3.Error, OSError) as exc:
        logger.warning("SQLite telegram_messages write failed: %s", exc)
    return pg_ok or sq_ok


def schedule_log_telegram_message(**kwargs: Any) -> None:
    """Fire-and-forget wrapper safe to call from sync or async Telegram hooks."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    task = loop.create_task(log_telegram_message(**kwargs))
    _BG_TASKS.add(task)
    task.add_done_callback(lambda t: (_BG_TASKS.discard(t), t.exception() if not t.cancelled() else None))


def load_notify_prefs() -> dict[str, Any]:
    path = _prefs_path()
    if not path.is_file():
        return {"categories": {}}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("categories"), dict):
            return data
    except (OSError, ValueError) as exc:
        logger.warning("Failed reading notify prefs %s: %s", path, exc)
    return {"categories": {}}


def save_notify_prefs(data: dict[str, Any]) -> None:
    path = _prefs_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except OSError as exc:
        logger.warning("Failed saving notify prefs %s: %s", path, exc)


def should_demote_to_digest(category: str) -> tuple[bool, str]:
    """Check whether ``category`` is currently snoozed or muted to digest tier."""
    clean_cat = str(category or "").strip().lower()
    if not clean_cat:
        return False, ""
    prefs = load_notify_prefs()
    entry = prefs.get("categories", {}).get(clean_cat)
    if not isinstance(entry, dict):
        return False, ""
    now = time.time()
    if float(entry.get("snooze_until") or 0.0) > now:
        return True, "snoozed"
    if str(entry.get("tier") or "") == "digest":
        return True, "muted_preference"
    return False, ""


async def record_alert_feedback(category: str, action: str, snooze_minutes: int = 120) -> dict[str, Any]:
    """Persist user 1-tap feedback to ``ha_notify_prefs.json`` and PG18 preference weights."""
    clean_cat = str(category or "").strip().lower()[:40]
    clean_act = str(action or "").strip().lower()
    if not clean_cat:
        return {"ok": False, "error": "missing_category"}

    prefs = load_notify_prefs()
    cats = prefs.setdefault("categories", {})
    entry = cats.setdefault(clean_cat, {"accepted": 0, "rejected": 0, "snooze_until": 0.0, "tier": "info"})
    now = time.time()

    if clean_act == "like":
        entry["accepted"] = int(entry.get("accepted") or 0) + 1
        entry["snooze_until"] = 0.0
        if entry.get("tier") == "digest" and entry["accepted"] >= int(entry.get("rejected") or 0) + 2:
            entry["tier"] = "info"
        summary = f"👍 Mehr wie „{clean_cat}“ gemerkt."
    elif clean_act == "less":
        entry["rejected"] = int(entry.get("rejected") or 0) + 1
        entry["tier"] = "digest"
        summary = f"🔇 „{clean_cat}“ wird künftig in den Digest sortiert."
    elif clean_act == "snooze":
        entry["snooze_until"] = now + max(15, int(snooze_minutes)) * 60.0
        summary = f"⏰ „{clean_cat}“ für {int(snooze_minutes // 60)} Std. stummgeschaltet."
    elif clean_act == "restore":
        entry["tier"] = "info"
        entry["snooze_until"] = 0.0
        summary = f"🔔 „{clean_cat}“ wieder sofort aktiv."
    else:
        return {"ok": False, "error": f"unknown_action:{clean_act}"}

    entry["updated_at"] = now
    save_notify_prefs(prefs)
    _BRIEFING_CACHE["ts"] = 0.0

    pool = await _get_pg_pool()
    if pool is not None and clean_act in ("like", "less", "restore"):
        acc = int(entry["accepted"])
        rej = int(entry["rejected"])
        weight = round((acc + 1.0) / (acc + rej + 2.0), 3)
        tier = str(entry["tier"])
        try:
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    INSERT INTO user_preference_weights (category, accepted_count, rejected_count, weight, recommended_tier, updated_at)
                    VALUES ($1, $2, $3, $4, $5, NOW())
                    ON CONFLICT (category) DO UPDATE SET
                        accepted_count = EXCLUDED.accepted_count,
                        rejected_count = EXCLUDED.rejected_count,
                        weight = EXCLUDED.weight,
                        recommended_tier = EXCLUDED.recommended_tier,
                        updated_at = NOW()
                    """,
                    clean_cat, acc, rej, weight, tier,
                )
        except Exception as exc:
            logger.debug("PG18 user_preference_weights upsert failed: %s", exc)

    return {"ok": True, "category": clean_cat, "action": clean_act, "tier": entry["tier"], "summary": summary}


def _host_infra_snapshot() -> dict[str, Any]:
    ram_free_gb, load5, disk_free_gb = 0.0, 0.0, 0.0
    for p in ("/host/proc/loadavg", "/proc/loadavg"):
        if os.path.exists(p):
            try:
                load5 = float(Path(p).read_text(encoding="utf-8").split()[1])
                break
            except (OSError, ValueError, IndexError):
                continue
    for p in ("/host/proc/meminfo", "/proc/meminfo"):
        if os.path.exists(p):
            try:
                for line in Path(p).read_text(encoding="utf-8").splitlines():
                    if line.startswith("MemAvailable:"):
                        ram_free_gb = round(int(line.split()[1]) / 1048576, 1)
                        break
                break
            except (OSError, ValueError, IndexError):
                continue
    try:
        st = os.statvfs("/host" if os.path.exists("/host") else "/")
        disk_free_gb = round((st.f_bavail * st.f_frsize) / (1024**3), 1)
    except OSError:
        disk_free_gb = 0.0
    return {"ram_free_gb": ram_free_gb, "disk_free_gb": disk_free_gb, "load5": round(load5, 2)}


async def build_briefing_context(force_refresh: bool = False) -> dict[str, Any]:
    """Build compact cached (<1.5s, 5m TTL) personalized Hermes context for HA briefings."""
    now = time.time()
    if not force_refresh and _BRIEFING_CACHE["data"] and (now - _BRIEFING_CACHE["ts"]) < DEFAULT_BRIEFING_TTL_SEC:
        return _BRIEFING_CACHE["data"]

    prefs = load_notify_prefs().get("categories", {})
    muted = sorted(k for k, v in prefs.items() if isinstance(v, dict) and v.get("tier") == "digest")
    snoozed = sorted(k for k, v in prefs.items() if isinstance(v, dict) and float(v.get("snooze_until") or 0.0) > now)
    open_loops: list[dict[str, Any]] = []
    pool = await _get_pg_pool()
    if pool is not None:
        try:
            async with pool.acquire() as conn:
                rows = await conn.fetch(
                    """
                    SELECT loop_id, category, title, due_at
                    FROM open_loops_ledger
                    WHERE status IN ('open', 'pending', 'active')
                    ORDER BY due_at ASC NULLS LAST, updated_at DESC
                    LIMIT 3
                    """
                )
                for r in rows:
                    open_loops.append(
                        {
                            "id": str(r["loop_id"]),
                            "category": str(r["category"] or "general"),
                            "title": str(r["title"] or "")[:90],
                            "due_at": r["due_at"].isoformat() if r["due_at"] else None,
                        }
                    )
        except Exception as exc:
            logger.debug("PG18 briefing open_loops lookup failed: %s", exc)

    oracle_digest_items: list[dict[str, Any]] = []
    for dp in (
        Path("/opt/data/scripts/state/pending_digest.json"),
        Path("/opt/docker/stacks/jarvis/data/hermes/scripts/state/pending_digest.json"),
    ):
        if dp.is_file():
            try:
                raw_d = json.loads(dp.read_text(encoding="utf-8"))
                items = raw_d.get("items") if isinstance(raw_d, dict) else []
                if isinstance(items, list):
                    oracle_digest_items = [
                        {
                            "source": str(it.get("source") or "oracle"),
                            "message": str(it.get("message") or "")[:140],
                            "count": int(it.get("count") or 1),
                        }
                        for it in items[-10:]
                        if isinstance(it, dict) and it.get("message")
                    ]
                    break
            except (OSError, ValueError) as exc:
                logger.debug("Oracle pending_digest read skipped (%s): %s", dp, exc)

    data = {
        "open_loops": open_loops,
        "open_loops_count": len(open_loops),
        "oracle_digest_items": oracle_digest_items,
        "infra": _host_infra_snapshot(),
        "muted_categories": muted,
        "snoozed_categories": snoozed,
        "generated_at": datetime.now(UTC).isoformat(),
    }
    _BRIEFING_CACHE["ts"] = now
    _BRIEFING_CACHE["data"] = data
    return data
