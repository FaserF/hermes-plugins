"""aiohttp endpoints for Home Assistant -> Telegram notifications and exec proxy."""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger(__name__)

try:
    from aiohttp import web  # type: ignore[import-not-found]
except ImportError:
    web = None  # type: ignore[assignment]

if __package__:
    from .ha_notify import (
        HUB_EXEC_URLS,
        _append_feedback_row,
        _check_dedup,
        _record_ha_delivery,
        _tg_post_json,
        _verify_bearer,
        build_briefing_context,
        build_telegram_inline_keyboard,
        check_burst_limit,
        check_content_hash_dedup,
        clear_tag_message,
        delete_telegram_message,
        edit_telegram_message,
        enrich_notification_text,
        fetch_ha_media_bytes,
        get_tag_message,
        is_quiet_hours_now,
        prepare_formatted_text,
        proxy_ha_exec_request,
        resolve_chat_target,
        resolve_thread_id,
        send_telegram_direct,
        send_telegram_location_impl,
        send_telegram_media,
        send_telegram_poll,
        should_demote_to_digest,
    )
else:
    from ha_notify import (  # type: ignore[no-redef]
        HUB_EXEC_URLS,
        _append_feedback_row,
        _check_dedup,
        _record_ha_delivery,
        _tg_post_json,
        _verify_bearer,
        build_briefing_context,
        build_telegram_inline_keyboard,
        check_burst_limit,
        check_content_hash_dedup,
        clear_tag_message,
        delete_telegram_message,
        edit_telegram_message,
        enrich_notification_text,
        fetch_ha_media_bytes,
        get_tag_message,
        is_quiet_hours_now,
        prepare_formatted_text,
        proxy_ha_exec_request,
        resolve_chat_target,
        resolve_thread_id,
        send_telegram_direct,
        send_telegram_location_impl,
        send_telegram_media,
        send_telegram_poll,
        should_demote_to_digest,
    )

async def handle_ha_notify(request: Any) -> Any:
    """Handle POST /api/ha/notify with tag edit, media, poll, location & chat-map safety."""
    if not web:
        return None
    if not _verify_bearer(request):
        logger.warning("Rejected unauthenticated HA notify call")
        return web.json_response({"error": "Unauthorized", "code": "invalid_api_key"}, status=401)
    try:
        data = await request.json()
    except Exception:
        return web.json_response({"error": "Invalid JSON body"}, status=400)
    if not isinstance(data, dict):
        return web.json_response({"error": "Expected JSON object"}, status=400)

    extra = data.get("data") if isinstance(data.get("data"), dict) else {}
    resolved_chat_id, is_owner_dm = resolve_chat_target(data.get("chat_id"))
    if not resolved_chat_id:
        logger.warning("Skipping unmapped HA chat_id=%r", data.get("chat_id"))
        return web.json_response({"success": False, "skipped": "unmapped_or_inaccessible_chat"}, status=200)

    thread_id = resolve_thread_id(
        data.get("thread_id") or extra.get("topic"),
        is_owner_dm=is_owner_dm,
        group_thread_id=extra.get("group_thread_id"),
    )
    disable_notification = bool(data.get("disable_notification", extra.get("disable_notification", False)))
    parse_mode = data.get("parse_mode") or extra.get("parse_mode", "Markdown")
    markup = build_telegram_inline_keyboard(data.get("inline_keyboard") or extra.get("inline_keyboard"))
    delete_mid = data.get("delete_message_id") or extra.get("delete_message_id")
    edit_mid = data.get("edit_message_id") or extra.get("edit_message_id")
    edit_markup_only = bool(data.get("edit_reply_markup_only") or extra.get("edit_reply_markup_only"))
    tag = str(data.get("tag") or extra.get("tag") or data.get("replace_tag") or extra.get("replace_tag") or "").strip()

    if delete_mid:
        deleted = await delete_telegram_message(resolved_chat_id, int(delete_mid))
        return web.json_response({"success": deleted, "deleted_message_id": int(delete_mid)})
    if edit_mid and edit_markup_only:
        res = await edit_telegram_message(resolved_chat_id, int(edit_mid), reply_markup=markup, reply_markup_only=True)
        return web.json_response(res, status=200 if res.get("success") else 500)

    poll_spec = extra.get("poll") or data.get("poll")
    if isinstance(poll_spec, dict) and poll_spec.get("question") and poll_spec.get("options"):
        opts = [str(o) for o in poll_spec["options"]] if isinstance(poll_spec.get("options"), list) else []
        poll_res = await send_telegram_poll(
            resolved_chat_id,
            str(poll_spec["question"]),
            opts,
            thread_id,
            bool(poll_spec.get("is_anonymous", False)),
            bool(poll_spec.get("allows_multiple_answers", False)),
            disable_notification,
        )
        return web.json_response(poll_res, status=200 if (poll_res.get("success") or poll_res.get("skipped")) else 500)

    loc = data.get("location") or extra.get("location")
    if isinstance(loc, dict) and loc.get("latitude") is not None and loc.get("longitude") is not None:
        loc_res = await send_telegram_location_impl(
            resolved_chat_id,
            float(loc["latitude"]),
            float(loc["longitude"]),
            thread_id=thread_id,
            reply_markup=markup,
            disable_notification=disable_notification,
            post_json_fn=_tg_post_json,
        )
        return web.json_response(loc_res, status=200 if loc_res.get("success") else 500)

    message = str(data.get("message") or "")
    title = str(data.get("title") or "")
    photo_ha_path = str(data.get("photo_ha_path") or extra.get("photo_ha_path") or "").strip()
    photo_url = str(data.get("photo_url") or extra.get("photo_url") or "").strip()
    document_url = str(data.get("document_url") or extra.get("document_url") or "").strip()
    if not (message or photo_ha_path or photo_url or document_url):
        return web.json_response({"error": "Missing 'message' or media parameter"}, status=400)

    dedup_key = str(extra.get("dedup_key") or data.get("dedup_key") or "").strip()
    category = str(extra.get("category") or data.get("category") or "").strip().lower()
    want_feedback = bool(extra.get("feedback") or data.get("feedback"))
    try:
        cooldown_minutes = float(extra.get("cooldown_minutes") or data.get("cooldown_minutes") or 0)
    except (TypeError, ValueError):
        cooldown_minutes = 0.0
    is_urgent = bool(extra.get("urgent") or data.get("urgent"))
    if category and not is_urgent:
        demote, demote_reason = should_demote_to_digest(category)
        if demote:
            return web.json_response(
                {
                    "success": True,
                    "suppressed": True,
                    "demote_to_digest": True,
                    "reason": demote_reason,
                    "category": category,
                },
                status=200,
            )
    defer_qh = bool(extra.get("defer_in_quiet_hours") or data.get("defer_in_quiet_hours"))
    if defer_qh and not is_urgent and is_owner_dm and is_quiet_hours_now():
        return web.json_response(
            {
                "success": True,
                "suppressed": True,
                "demote_to_digest": True,
                "reason": "quiet_hours",
                "category": category,
            },
            status=200,
        )
    if dedup_key and cooldown_minutes > 0 and not is_urgent and _check_dedup(dedup_key, cooldown_minutes):
        return web.json_response({"success": True, "suppressed": True, "dedup_key": dedup_key}, status=200)
    if not is_urgent and is_owner_dm and not edit_mid:
        dedup_window = 2.0 if tag else 15.0
        if check_content_hash_dedup(resolved_chat_id, thread_id, title, message, cooldown_minutes=dedup_window):
            return web.json_response(
                {"success": True, "suppressed": True, "reason": "content_dedup"},
                status=200,
            )
        if not tag and check_burst_limit(resolved_chat_id, thread_id, max_count=5, window_seconds=600.0):
            return web.json_response(
                {
                    "success": True,
                    "suppressed": True,
                    "demote_to_digest": True,
                    "reason": "burst_limit",
                    "category": category,
                },
                status=200,
            )
    if want_feedback and category and is_owner_dm and not edit_markup_only:
        markup = _append_feedback_row(markup, category)

    if bool(data.get("enrich", False)) and message:
        final_text, eff_pm = await enrich_notification_text(message=message, title=title), "HTML"
    else:
        final_text, eff_pm = prepare_formatted_text(message, title, parse_mode)

    if photo_ha_path or photo_url or document_url:
        p_bytes = await fetch_ha_media_bytes(photo_ha_path) if photo_ha_path else None
        if photo_ha_path and p_bytes is None and not photo_url and not message:
            return web.json_response({"success": False, "error": f"Failed fetching {photo_ha_path}"}, status=502)
        if not (photo_ha_path and p_bytes is None and not photo_url):
            m_res = await send_telegram_media(
                resolved_chat_id,
                caption=final_text,
                parse_mode=eff_pm,
                thread_id=thread_id,
                reply_markup=markup,
                disable_notification=disable_notification,
                photo_bytes=p_bytes,
                photo_url=photo_url,
                document_url=document_url,
            )
            if m_res.get("success") and m_res.get("message_id"):
                _record_ha_delivery(
                    resolved_chat_id,
                    int(m_res["message_id"]),
                    tag=tag,
                    thread_id=thread_id,
                    category=category,
                    text=final_text,
                )
            return web.json_response(m_res, status=200 if (m_res.get("success") or m_res.get("skipped")) else 500)

    target_edit_id = int(edit_mid) if edit_mid else (get_tag_message(resolved_chat_id, tag) if tag else None)
    if target_edit_id:
        ed_res = await edit_telegram_message(resolved_chat_id, target_edit_id, final_text, markup, eff_pm)
        if ed_res.get("success"):
            _record_ha_delivery(
                resolved_chat_id,
                target_edit_id,
                tag=tag,
                thread_id=thread_id,
                category=category,
                text=final_text,
                default_sender="edit",
                result=ed_res,
            )
            return web.json_response(ed_res, status=200)
        if tag and not edit_mid:
            clear_tag_message(resolved_chat_id, tag)

    result = await send_telegram_direct(
        chat_id=resolved_chat_id,
        text=final_text,
        thread_id=thread_id,
        reply_markup=markup,
        disable_notification=disable_notification,
        parse_mode=eff_pm,
    )
    if result.get("success") and result.get("message_id"):
        _record_ha_delivery(
            resolved_chat_id,
            int(result["message_id"]),
            tag=tag,
            thread_id=thread_id,
            category=category,
            text=final_text,
            result=result,
        )
    return web.json_response(result, status=200 if (result.get("success") or result.get("skipped")) else 500)


async def handle_ha_briefing_context(request: Any) -> Any:
    """Serve compact personalized Hermes briefing context to Home Assistant."""
    if not web:
        return None
    if not _verify_bearer(request):
        return web.json_response({"error": "Unauthorized", "code": "invalid_api_key"}, status=401)
    force = request.query.get("refresh") in ("1", "true", "yes")
    return web.json_response(await build_briefing_context(force_refresh=force), status=200)


async def handle_ha_exec_proxy(request: Any) -> Any:
    return await proxy_ha_exec_request(request, HUB_EXEC_URLS)


def wire_api_server_handlers(app: Any, adapter: Any = None) -> None:
    """Wire /api/ha/notify, /api/ha/briefing-context, and /api/ha/exec proxy onto :8642."""
    try:
        app.router.add_post("/api/ha/notify", handle_ha_notify)
        app.router.add_get("/api/ha/briefing-context", handle_ha_briefing_context)
        app.router.add_post("/api/ha/exec", handle_ha_exec_proxy)
        app.router.add_get("/api/ha/exec/{exec_id}", handle_ha_exec_proxy)
        logger.info("[ha_bridge] Wired /api/ha/notify, /api/ha/briefing-context + /api/ha/exec proxy onto :8642!")
    except Exception as exc:
        logger.error("[ha_bridge] Failed wiring API Server handlers: %s", exc)
