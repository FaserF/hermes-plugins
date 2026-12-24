"""Home Assistant Telegram Notification, Media, Tag-Edit & Exec Proxy Handler for Hermes."""

from __future__ import annotations

import hmac
import logging
import os
from typing import Any

try:
    import aiohttp
    from aiohttp import web
except ImportError:
    aiohttp = None  # type: ignore[assignment]
    web = None  # type: ignore[assignment]

try:
    from .ha_notify_helpers import (  # noqa: I001
        DEFAULT_SMARTHOME_THREAD_ID,  # noqa: F401
        build_telegram_inline_keyboard,
        check_and_record_dedup,
        check_burst_limit,
        check_content_hash_dedup,
        clear_tag_message,
        fetch_ha_media_bytes_from_urls,
        get_primary_owner_id,
        get_tag_message,
        is_quiet_hours_now,
        prepare_formatted_text,
        proxy_ha_exec_request,
        resolve_chat_target,
        resolve_thread_id,
        save_tag_message,
    )
    from .ha_notify_transport import (
        append_feedback_row as _append_feedback_row,
        edit_telegram_message_impl,
        enrich_notification_text_impl,
        ha_api_call_impl,
        is_chat_inaccessible_error as _is_chat_inaccessible_error,  # noqa: F401
        is_parse_entity_error as _is_parse_entity_error,  # noqa: F401
        resolve_ha_credentials as _resolve_ha_credentials,
        send_telegram_direct_impl,
        send_telegram_location_impl,
        send_telegram_media_impl,
        send_telegram_poll_impl,
        serialize_markup as _serialize_markup,  # noqa: F401
        tg_post_json,
    )
    from .telegram_audit import build_briefing_context, schedule_log_telegram_message, should_demote_to_digest
except (ImportError, ValueError):
    from ha_notify_helpers import (  # type: ignore[no-redef]  # noqa: I001
        DEFAULT_SMARTHOME_THREAD_ID,  # noqa: F401
        check_and_record_dedup,
        fetch_ha_media_bytes_from_urls,
        get_primary_owner_id,
        prepare_formatted_text,
        save_tag_message,
    )
    from ha_notify_transport import (  # type: ignore[no-redef]
        edit_telegram_message_impl,
        enrich_notification_text_impl,
        ha_api_call_impl,
        is_chat_inaccessible_error as _is_chat_inaccessible_error,  # noqa: F401
        is_parse_entity_error as _is_parse_entity_error,  # noqa: F401
        resolve_ha_credentials as _resolve_ha_credentials,
        send_telegram_direct_impl,
        send_telegram_media_impl,
        send_telegram_poll_impl,
        serialize_markup as _serialize_markup,  # noqa: F401
        tg_post_json,
    )
    from telegram_audit import (  # type: ignore[no-redef]
        schedule_log_telegram_message,
    )

logger = logging.getLogger("hermes.plugins.ha_notify")

HA_FALLBACK_IP_URL = os.getenv("HA_FALLBACK_URL", "")
HUB_EXEC_URLS = ("http://jarvis-hub:8090", "http://127.0.0.1:8090")

HASS_URL, HASS_TOKEN = _resolve_ha_credentials()
API_SERVER_KEY = os.getenv("API_SERVER_KEY") or os.getenv("HERMES_API_KEY") or ""
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_ALLOWED_USER_ID = get_primary_owner_id()
OMNIROUTE_URL = os.getenv("OMNIROUTE_URL", "http://omniroute:20128/v1")
OMNIROUTE_API_KEY = os.getenv("OMNIROUTE_HERMES_API_KEY") or os.getenv("OMNIROUTE_API_KEY", "")

_SHARED_SESSION: Any = None


class _DedupCacheCompat(dict):
    """Compat wrapper so legacy ``_DEDUP_CACHE.clear()`` resets SQLite dedup."""

    def clear(self) -> None:
        super().clear()
        try:
            try:
                from .ha_notify_helpers import _open_tags_db
            except (ImportError, ValueError):
                from ha_notify_helpers import _open_tags_db  # type: ignore[no-redef]
            with _open_tags_db() as conn:
                conn.execute("DELETE FROM ha_notify_dedup")
        except Exception as exc:
            logger.debug("Dedup SQLite clear note: %s", exc)


_DEDUP_CACHE: dict[str, float] = _DedupCacheCompat()


async def _get_http_session() -> Any:
    global _SHARED_SESSION
    if not aiohttp:
        return None
    if _SHARED_SESSION is None or _SHARED_SESSION.closed:
        connector = aiohttp.TCPConnector(limit=20, keepalive_timeout=30)
        _SHARED_SESSION = aiohttp.ClientSession(connector=connector, timeout=aiohttp.ClientTimeout(total=12.0))
    return _SHARED_SESSION


def _check_dedup(dedup_key: str, cooldown_minutes: float) -> bool:
    return check_and_record_dedup(dedup_key, cooldown_minutes)


def _ha_candidate_urls() -> list[str]:
    base = (os.getenv("HASS_URL") or HASS_URL or "http://homeassistant.local:8123").rstrip("/")
    urls = [base]
    if HA_FALLBACK_IP_URL not in urls:
        urls.append(HA_FALLBACK_IP_URL)
    return urls


def _ha_headers() -> dict[str, str]:
    tok = os.getenv("HASS_TOKEN") or HASS_TOKEN
    return {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}


async def ha_api_call(method: str, path: str, json_data: dict[str, Any] | None = None, timeout: float = 8.0) -> Any:
    """Execute Home Assistant REST API call with direct Tailnet IP fallback + 1 retry."""
    return await ha_api_call_impl(
        method,
        path,
        get_session_fn=_get_http_session,
        candidate_urls=_ha_candidate_urls(),
        headers=_ha_headers(),
        json_data=json_data,
        timeout=timeout,
    )


async def ha_get_state(entity_id: str) -> dict[str, Any] | None:
    return await ha_api_call("GET", f"states/{entity_id}")


async def ha_call_service(domain: str, service: str, service_data: dict[str, Any] | None = None) -> bool:
    return (await ha_api_call("POST", f"services/{domain}/{service}", service_data or {})) is not None


async def ha_fire_event(event_type: str, event_data: dict[str, Any]) -> bool:
    return (await ha_api_call("POST", f"events/{event_type}", event_data)) is not None


async def fetch_ha_media_bytes(ha_path: str, timeout: float = 12.0) -> tuple[bytes, str] | None:
    return await fetch_ha_media_bytes_from_urls(
        ha_path, _ha_candidate_urls(), os.getenv("HASS_TOKEN") or HASS_TOKEN, timeout=timeout
    )


async def enrich_notification_text(message: str, title: str | None = None) -> str:
    """Optional OmniRoute AI beautification (auto/fast, HTML) when enrich=True."""
    return await enrich_notification_text_impl(
        message,
        title,
        get_session_fn=_get_http_session,
        prepare_text_fn=prepare_formatted_text,
        omniroute_url=OMNIROUTE_URL,
        omniroute_api_key=OMNIROUTE_API_KEY,
    )


async def _tg_post_json(method: str, payload: dict[str, Any], timeout: float = 12.0) -> tuple[int, dict[str, Any]]:
    return await tg_post_json(
        method, payload, get_session_fn=_get_http_session, bot_token=TELEGRAM_BOT_TOKEN, timeout=timeout
    )


async def send_telegram_direct(
    chat_id: str | int,
    text: str,
    thread_id: str | int | None = None,
    reply_markup: Any = None,
    disable_notification: bool = False,
    parse_mode: str | None = "Markdown",
) -> dict[str, Any]:
    return await send_telegram_direct_impl(
        chat_id,
        text,
        thread_id=thread_id,
        reply_markup=reply_markup,
        disable_notification=disable_notification,
        parse_mode=parse_mode,
        prepare_text_fn=prepare_formatted_text,
        post_json_fn=_tg_post_json,
    )


async def edit_telegram_message(
    chat_id: str | int,
    message_id: int,
    text: str = "",
    reply_markup: Any = None,
    parse_mode: str | None = "Markdown",
    reply_markup_only: bool = False,
) -> dict[str, Any]:
    return await edit_telegram_message_impl(
        chat_id,
        message_id,
        text=text,
        reply_markup=reply_markup,
        parse_mode=parse_mode,
        reply_markup_only=reply_markup_only,
        prepare_text_fn=prepare_formatted_text,
        post_json_fn=_tg_post_json,
    )


async def send_telegram_media(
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
) -> dict[str, Any]:
    return await send_telegram_media_impl(
        chat_id,
        caption=caption,
        parse_mode=parse_mode,
        thread_id=thread_id,
        reply_markup=reply_markup,
        disable_notification=disable_notification,
        photo_bytes=photo_bytes,
        photo_url=photo_url,
        document_url=document_url,
        bot_token=TELEGRAM_BOT_TOKEN,
        get_session_fn=_get_http_session,
        prepare_text_fn=prepare_formatted_text,
        post_json_fn=_tg_post_json,
    )


async def send_telegram_poll(
    chat_id: str | int,
    question: str,
    options: list[str],
    thread_id: str | int | None = None,
    is_anonymous: bool = False,
    allows_multiple_answers: bool = False,
    disable_notification: bool = False,
) -> dict[str, Any]:
    return await send_telegram_poll_impl(
        chat_id,
        question,
        options,
        thread_id=thread_id,
        is_anonymous=is_anonymous,
        allows_multiple_answers=allows_multiple_answers,
        disable_notification=disable_notification,
        post_json_fn=_tg_post_json,
    )


async def delete_telegram_message(chat_id: str | int, message_id: int) -> bool:
    cid: int | str = int(chat_id) if str(chat_id).lstrip("-").isdigit() else chat_id
    status, data = await _tg_post_json("deleteMessage", {"chat_id": cid, "message_id": int(message_id)}, timeout=10.0)
    return bool(status == 200 and data.get("ok"))


def _verify_bearer(request: Any) -> bool:
    auth_header = request.headers.get("Authorization", "")
    token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else ""
    expected = API_SERVER_KEY or os.getenv("API_SERVER_KEY") or os.getenv("HERMES_API_KEY") or ""
    return bool(expected and token and hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")))


def _record_ha_delivery(
    chat_id: str,
    message_id: int,
    *,
    tag: str,
    thread_id: int | None,
    category: str,
    text: str,
    default_sender: str = "notify",
    result: dict[str, Any] | None = None,
) -> None:
    if tag:
        save_tag_message(chat_id, tag, message_id, thread_id)
        if result is not None:
            result["tag"] = tag
    schedule_log_telegram_message(
        message_id=f"ha:{chat_id}:{message_id}",
        chat_id=chat_id,
        thread_id=thread_id,
        sender=f"HA:{category or default_sender}",
        text=text,
    )

if __package__:
    from .ha_notify_http import (
        handle_ha_briefing_context,
        handle_ha_exec_proxy,
        handle_ha_notify,
        wire_api_server_handlers,
    )
else:
    from ha_notify_http import (  # type: ignore[no-redef]
        handle_ha_briefing_context,
        handle_ha_exec_proxy,
        handle_ha_notify,
        wire_api_server_handlers,
    )
