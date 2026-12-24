"""Low-level Telegram Bot API transport helpers for Home Assistant notifications."""

from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import Awaitable, Callable
from typing import Any

try:
    import aiohttp
except ImportError:
    aiohttp = None  # type: ignore[assignment]

logger = logging.getLogger("hermes.plugins.ha_notify")


def serialize_markup(reply_markup: Any) -> dict[str, Any] | None:
    if reply_markup is None:
        return None
    if hasattr(reply_markup, "to_dict"):
        return reply_markup.to_dict()
    return reply_markup if isinstance(reply_markup, dict) else None


def is_chat_inaccessible_error(desc: str, status: int) -> bool:
    low = (desc or "").lower()
    return status == 403 or any(
        p in low
        for p in ("chat not found", "bot was kicked", "bot is not a member", "user is deactivated", "have no rights")
    )


def is_parse_entity_error(desc: str) -> bool:
    low = (desc or "").lower()
    return any(p in low for p in ("entity", "parse", "can't find end"))


def append_feedback_row(markup: Any, category: str) -> Any:
    cat = str(category or "").strip().lower()[:32]
    if not cat:
        return markup
    fb_row = [
        {"text": "👍", "callback_data": f"fb:like:{cat}"},
        {"text": "⏰ 2h", "callback_data": f"fb:snooze:{cat}"},
        {"text": "🔇 Weniger", "callback_data": f"fb:less:{cat}"},
    ]
    serialized = serialize_markup(markup)
    rows = list((serialized or {}).get("inline_keyboard") or [])
    if any(
        isinstance(r, list) and any(str(b.get("callback_data", "")).startswith("fb:") for b in r if isinstance(b, dict))
        for r in rows
    ):
        return serialized
    rows.append(fb_row)
    return {"inline_keyboard": rows}


async def tg_post_json(
    method: str,
    payload: dict[str, Any],
    *,
    get_session_fn: Callable[[], Awaitable[Any]],
    bot_token: str,
    timeout: float = 12.0,
) -> tuple[int, dict[str, Any]]:
    tok = os.getenv("TELEGRAM_BOT_TOKEN") or bot_token
    session = await get_session_fn()
    if session is None or not tok:
        return 503, {"ok": False, "description": "Missing aiohttp or TELEGRAM_BOT_TOKEN"}
    url = f"https://api.telegram.org/bot{tok}/{method}"
    async with session.post(url, json=payload, timeout=aiohttp.ClientTimeout(total=timeout)) as resp:
        data = await resp.json(content_type=None)
        return resp.status, data if isinstance(data, dict) else {}


async def send_telegram_direct_impl(
    chat_id: str | int,
    text: str,
    *,
    thread_id: str | int | None = None,
    reply_markup: Any = None,
    disable_notification: bool = False,
    parse_mode: str | None = "Markdown",
    prepare_text_fn: Callable[..., tuple[str, str | None]],
    post_json_fn: Callable[..., Awaitable[tuple[int, dict[str, Any]]]],
) -> dict[str, Any]:
    """Deliver a message via Telegram Bot API with HTML auto-detect, Markdown safety & fallbacks."""
    formatted_text, effective_pm = prepare_text_fn(text, "", parse_mode)
    payload: dict[str, Any] = {
        "chat_id": int(chat_id) if str(chat_id).lstrip("-").isdigit() else chat_id,
        "text": formatted_text,
        "disable_notification": bool(disable_notification),
    }
    if effective_pm:
        payload["parse_mode"] = effective_pm
    if thread_id and str(thread_id).isdigit():
        payload["message_thread_id"] = int(thread_id)
    if (mk := serialize_markup(reply_markup)) is not None:
        payload["reply_markup"] = mk

    try:
        status, data = await post_json_fn("sendMessage", payload)
        if status == 200 and data.get("ok"):
            return {"success": True, "message_id": (data.get("result") or {}).get("message_id")}
        err = str(data.get("description") or f"HTTP {status}")
        if is_chat_inaccessible_error(err, status):
            logger.warning("Skipping inaccessible Telegram chat %s: %s", chat_id, err)
            return {"success": False, "skipped": "unmapped_or_inaccessible_chat", "error": err}
        if "thread" in err.lower() and "message_thread_id" in payload:
            fb_thread = {k: v for k, v in payload.items() if k != "message_thread_id"}
            st2, d2 = await post_json_fn("sendMessage", fb_thread)
            if st2 == 200 and d2.get("ok"):
                return {"success": True, "message_id": (d2.get("result") or {}).get("message_id")}
            err = str(d2.get("description") or err)
        if effective_pm and is_parse_entity_error(err):
            fb = {k: v for k, v in payload.items() if k != "parse_mode"}
            st3, d3 = await post_json_fn("sendMessage", fb)
            if st3 == 200 and d3.get("ok"):
                return {"success": True, "message_id": (d3.get("result") or {}).get("message_id"), "fallback": True}
            err = str(d3.get("description") or err)
        logger.warning("Telegram sendMessage failed: %s", err)
        return {"success": False, "error": err}
    except Exception as exc:
        logger.error("Telegram sendMessage exception: %s", exc)
        return {"success": False, "error": str(exc)}


async def edit_telegram_message_impl(
    chat_id: str | int,
    message_id: int,
    *,
    text: str = "",
    reply_markup: Any = None,
    parse_mode: str | None = "Markdown",
    reply_markup_only: bool = False,
    prepare_text_fn: Callable[..., tuple[str, str | None]],
    post_json_fn: Callable[..., Awaitable[tuple[int, dict[str, Any]]]],
) -> dict[str, Any]:
    """Edit an existing Telegram message text or inline keyboard in-place."""
    cid: int | str = int(chat_id) if str(chat_id).lstrip("-").isdigit() else chat_id
    mk = serialize_markup(reply_markup)
    if reply_markup_only:
        payload: dict[str, Any] = {"chat_id": cid, "message_id": int(message_id)}
        if mk is not None:
            payload["reply_markup"] = mk
        status, data = await post_json_fn("editMessageReplyMarkup", payload)
        if (status == 200 and data.get("ok")) or "message is not modified" in str(
            data.get("description", "")
        ).lower():
            return {"success": True, "message_id": int(message_id), "edited_message_id": int(message_id)}
        return {"success": False, "error": str(data.get("description") or f"HTTP {status}")}

    formatted_text, effective_pm = prepare_text_fn(text, "", parse_mode)
    payload = {"chat_id": cid, "message_id": int(message_id), "text": formatted_text}
    if effective_pm:
        payload["parse_mode"] = effective_pm
    if mk is not None:
        payload["reply_markup"] = mk
    try:
        status, data = await post_json_fn("editMessageText", payload)
        desc = str(data.get("description") or "")
        if (status == 200 and data.get("ok")) or "message is not modified" in desc.lower():
            return {"success": True, "message_id": int(message_id), "edited_message_id": int(message_id)}
        if effective_pm and is_parse_entity_error(desc):
            fb = {k: v for k, v in payload.items() if k != "parse_mode"}
            st2, d2 = await post_json_fn("editMessageText", fb)
            if (st2 == 200 and d2.get("ok")) or "message is not modified" in str(
                d2.get("description", "")
            ).lower():
                return {"success": True, "message_id": int(message_id), "edited_message_id": int(message_id)}
            desc = str(d2.get("description") or desc)
        return {"success": False, "error": desc or f"HTTP {status}"}
    except Exception as exc:
        return {"success": False, "error": str(exc)}


async def send_telegram_media_impl(
    chat_id: str | int,
    *,
    caption: str = "",
    parse_mode: str | None = "Markdown",
    thread_id: int | None = None,
    reply_markup: Any = None,
    disable_notification: bool = False,
    photo_bytes: tuple[bytes, str] | None = None,
    photo_url: str = "",
    document_url: str = "",
    bot_token: str,
    get_session_fn: Callable[[], Awaitable[Any]],
    prepare_text_fn: Callable[..., tuple[str, str | None]],
    post_json_fn: Callable[..., Awaitable[tuple[int, dict[str, Any]]]],
) -> dict[str, Any]:
    """Send photo (multipart bytes or URL) or document URL via Telegram Bot API."""
    tok = os.getenv("TELEGRAM_BOT_TOKEN") or bot_token
    if not aiohttp or not tok:
        return {"success": False, "error": "Missing aiohttp or TELEGRAM_BOT_TOKEN"}
    cid: int | str = int(chat_id) if str(chat_id).lstrip("-").isdigit() else chat_id
    fmt_cap, eff_pm = prepare_text_fn(caption, "", parse_mode) if caption else ("", None)
    mk = serialize_markup(reply_markup)

    if photo_bytes is not None:
        raw_bytes, ctype = photo_bytes
        form = aiohttp.FormData()
        form.add_field("chat_id", str(cid))
        form.add_field("disable_notification", "true" if disable_notification else "false")
        if fmt_cap:
            form.add_field("caption", fmt_cap[:1024])
            if eff_pm:
                form.add_field("parse_mode", eff_pm)
        if thread_id:
            form.add_field("message_thread_id", str(thread_id))
        if mk is not None:
            form.add_field("reply_markup", json.dumps(mk))
        ext = "png" if "png" in ctype else "jpg"
        form.add_field("photo", raw_bytes, filename=f"snapshot.{ext}", content_type=ctype)
        session = await get_session_fn()
        if session is None:
            return {"success": False, "error": "Missing aiohttp"}
        async with session.post(
            f"https://api.telegram.org/bot{tok}/sendPhoto", data=form, timeout=aiohttp.ClientTimeout(total=20.0)
        ) as resp:
            res = await resp.json(content_type=None)
            if resp.status == 200 and isinstance(res, dict) and res.get("ok"):
                return {"success": True, "message_id": (res.get("result") or {}).get("message_id")}
            err = str((res or {}).get("description") or f"HTTP {resp.status}")
            if is_chat_inaccessible_error(err, resp.status):
                return {"success": False, "skipped": "unmapped_or_inaccessible_chat", "error": err}
            return {"success": False, "error": err}

    method, field = ("sendDocument", "document") if document_url else ("sendPhoto", "photo")
    payload: dict[str, Any] = {
        "chat_id": cid,
        field: document_url or photo_url,
        "disable_notification": bool(disable_notification),
    }
    if fmt_cap:
        payload["caption"] = fmt_cap[:1024]
        if eff_pm:
            payload["parse_mode"] = eff_pm
    if thread_id:
        payload["message_thread_id"] = int(thread_id)
    if mk is not None:
        payload["reply_markup"] = mk
    status, data = await post_json_fn(method, payload, timeout=20.0)
    if status == 200 and data.get("ok"):
        return {"success": True, "message_id": (data.get("result") or {}).get("message_id")}
    err = str(data.get("description") or f"HTTP {status}")
    if is_chat_inaccessible_error(err, status):
        return {"success": False, "skipped": "unmapped_or_inaccessible_chat", "error": err}
    return {"success": False, "error": err}


def resolve_ha_credentials() -> tuple[str, str]:
    """Resolve Home Assistant URL and token strictly from env or runtime config.yaml."""
    url = (
        os.getenv("HASS_URL")
        or os.getenv("HOME_ASSISTANT_URL")
        or os.getenv("HA_URL")
        or "http://homeassistant.local:8123"
    ).rstrip("/")
    token = os.getenv("HASS_TOKEN") or os.getenv("HOME_ASSISTANT_TOKEN") or os.getenv("HA_TOKEN") or ""
    if not token:
        for path in (os.path.expanduser("~/.hermes/config.yaml"), "/opt/data/config.yaml", "/opt/hermes/config.yaml"):
            if os.path.exists(path):
                try:
                    import yaml  # type: ignore[import-untyped]

                    with open(path, encoding="utf-8") as fh:
                        cfg_data = yaml.safe_load(fh) or {}
                    ha_cfg = cfg_data.get("platforms", {}).get("homeassistant", {})
                    if ha_cfg.get("token"):
                        token = str(ha_cfg["token"])
                    if ha_cfg.get("url") and not os.getenv("HASS_URL"):
                        url = str(ha_cfg["url"]).rstrip("/")
                    if token:
                        break
                except Exception as exc:
                    logger.debug("Fallback config.yaml HA lookup note (%s): %s", path, exc)
    return url, token


async def ha_api_call_impl(
    method: str,
    path: str,
    *,
    get_session_fn: Callable[[], Awaitable[Any]],
    candidate_urls: list[str],
    headers: dict[str, str],
    json_data: dict[str, Any] | None = None,
    timeout: float = 8.0,
) -> Any:
    """Execute Home Assistant REST API call with direct Tailnet IP fallback + 1 retry."""
    session = await get_session_fn()
    if session is None or aiohttp is None:
        return None
    clean_path = path.lstrip("/")
    for idx, base_url in enumerate(candidate_urls):
        url = f"{base_url}/api/{clean_path}"
        try:
            async with session.request(
                method, url, headers=headers, json=json_data, timeout=aiohttp.ClientTimeout(total=timeout)
            ) as resp:
                if resp.status in (200, 201):
                    return await resp.json()
                body_txt = await resp.text()
                logger.warning("HA API %s %s (%s) HTTP %s: %s", method, clean_path, base_url, resp.status, body_txt[:180])
                if resp.status < 500:
                    return None
        except Exception as exc:
            logger.warning("HA API %s %s (%s) error: %s", method, clean_path, base_url, exc)
        if idx + 1 < len(candidate_urls):
            await asyncio.sleep(0.35)
    return None


async def enrich_notification_text_impl(
    message: str,
    title: str | None,
    *,
    get_session_fn: Callable[[], Awaitable[Any]],
    prepare_text_fn: Callable[..., tuple[str, str | None]],
    omniroute_url: str,
    omniroute_api_key: str,
) -> str:
    """Optional OmniRoute AI beautification (auto/fast, HTML) when enrich=True."""
    fallback, _ = prepare_text_fn(message, title or "", "HTML")
    session = await get_session_fn()
    if session is None or aiohttp is None:
        return fallback
    sys_prompt = (
        "Du bist Fabians Smart-Home-Assistent Hermes. Formatiere diese Home-Assistant-Meldung auf Deutsch "
        "in sauberem Telegram-HTML (nur <b>, <i>, <code>). Behalte alle Zahlen/Uhrzeiten exakt bei. Max 3-5 Zeilen, nur der Text."
    )
    user_prompt = f"Titel: {title}\nNachricht: {message}" if title else message
    try:
        async with session.post(
            f"{omniroute_url}/chat/completions",
            headers={"Authorization": f"Bearer {omniroute_api_key}", "Content-Type": "application/json"},
            json={
                "model": "auto/fast",
                "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_prompt}],
                "temperature": 0.2,
                "max_tokens": 400,
            },
            timeout=aiohttp.ClientTimeout(total=6.0),
        ) as resp:
            if resp.status == 200:
                data = await resp.json()
                content = (data.get("choices") or [{}])[0].get("message", {}).get("content", "").strip()
                if content:
                    return content
    except Exception as exc:
        logger.debug("OmniRoute enrichment fallback (%s)", exc)
    return fallback


async def send_telegram_location_impl(
    chat_id: str | int,
    latitude: float,
    longitude: float,
    *,
    thread_id: int | None = None,
    reply_markup: Any = None,
    disable_notification: bool = False,
    post_json_fn: Callable[..., Awaitable[tuple[int, dict[str, Any]]]],
) -> dict[str, Any]:
    """Send a Telegram location message via Bot API."""
    loc_payload: dict[str, Any] = {
        "chat_id": int(chat_id),
        "latitude": float(latitude),
        "longitude": float(longitude),
        "disable_notification": disable_notification,
    }
    if thread_id:
        loc_payload["message_thread_id"] = thread_id
    if (mk := serialize_markup(reply_markup)) is not None:
        loc_payload["reply_markup"] = mk
    st, d_loc = await post_json_fn("sendLocation", loc_payload)
    ok_loc = bool(st == 200 and d_loc.get("ok"))
    return {"success": ok_loc, "message_id": (d_loc.get("result") or {}).get("message_id")}


async def send_telegram_poll_impl(
    chat_id: str | int,
    question: str,
    options: list[str],
    *,
    thread_id: str | int | None = None,
    is_anonymous: bool = False,
    allows_multiple_answers: bool = False,
    disable_notification: bool = False,
    post_json_fn: Callable[..., Awaitable[tuple[int, dict[str, Any]]]],
) -> dict[str, Any]:
    clean_opts = [str(o).strip()[:100] for o in options if str(o).strip()][:10]
    if len(clean_opts) < 2:
        return {"success": False, "error": "Poll requires at least 2 options"}
    payload: dict[str, Any] = {
        "chat_id": int(chat_id) if str(chat_id).lstrip("-").isdigit() else chat_id,
        "question": str(question).strip()[:300],
        "options": [{"text": opt} for opt in clean_opts],
        "is_anonymous": bool(is_anonymous),
        "allows_multiple_answers": bool(allows_multiple_answers),
        "disable_notification": bool(disable_notification),
    }
    if thread_id and str(thread_id).isdigit():
        payload["message_thread_id"] = int(thread_id)
    status, data = await post_json_fn("sendPoll", payload)
    if status == 200 and data.get("ok"):
        return {"success": True, "message_id": (data.get("result") or {}).get("message_id")}
    err = str(data.get("description") or f"HTTP {status}")
    if is_chat_inaccessible_error(err, status):
        return {"success": False, "skipped": "unmapped_or_inaccessible_chat", "error": err}
    return {"success": False, "error": err}
