"""Telegram PTB command, callback, and topic-router wiring for ha_bridge."""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any

logger = logging.getLogger(__name__)

if __package__:
    from . import ha_bridge as _hb
    from .ha_bridge import (
        DEFAULT_SMARTHOME_THREAD_ID,
        HA_CALLBACK_PATTERN,
        TELEGRAM_ALLOWED_USER_ID,
        check_inbound_auth,
        extract_raw_topic_id,
        get_all_timers_summary,
        ha_call_service,
        ha_fire_event,
        ha_get_state,
        is_owner_user,
        load_configured_ha_commands,
        normalize_ha_command,
        start_hermes_timer,
    )
else:
    import ha_bridge as _hb  # type: ignore[no-redef]
    from ha_bridge import (  # type: ignore[no-redef]
        DEFAULT_SMARTHOME_THREAD_ID,
        HA_CALLBACK_PATTERN,
        TELEGRAM_ALLOWED_USER_ID,
        check_inbound_auth,
        extract_raw_topic_id,
        get_all_timers_summary,
        ha_call_service,
        ha_fire_event,
        ha_get_state,
        is_owner_user,
        load_configured_ha_commands,
        normalize_ha_command,
        start_hermes_timer,
    )

def _stop_handler_propagation() -> None:
    try:
        from telegram.ext import ApplicationHandlerStop
    except ImportError:
        return
    raise ApplicationHandlerStop


async def cmd_timer(update: Any, context: Any) -> None:
    """Handle /timer (owner-only): query running timers or start a new Hermes countdown."""
    user = getattr(update, "effective_user", None)
    chat = getattr(update, "effective_chat", None)
    uid = getattr(user, "id", None)
    cid = getattr(chat, "id", None)
    if not is_owner_user(uid):
        logger.warning("[ha_bridge] Blocked unauthorized /timer from user_id=%s chat_id=%s", uid, cid)
        _stop_handler_propagation()
        return

    args = getattr(context, "args", None) or []
    msg_obj = getattr(update, "effective_message", None)
    thread_id = extract_raw_topic_id(msg_obj) or DEFAULT_SMARTHOME_THREAD_ID
    if args and str(args[0]).isdigit():
        minutes = int(args[0])
        label = " ".join(args[1:]) if len(args) > 1 else f"{minutes}m Timer"
        await start_hermes_timer(minutes * 60, label, chat_id=cid or TELEGRAM_ALLOWED_USER_ID, thread_id=thread_id)
        if getattr(update, "message", None):
            await update.message.reply_text(f"⏱️ Timer *{label}* auf *{minutes} Minuten* gestellt!", parse_mode="Markdown")
        _stop_handler_propagation()
        return

    summary = await get_all_timers_summary()
    if getattr(update, "message", None):
        await update.message.reply_text(summary, parse_mode="Markdown")
    _stop_handler_propagation()


async def forward_command_to_ha(update: Any, context: Any) -> None:
    """Forward an authorized HA slash command straight to HA's event bus (zero LLM)."""
    message = getattr(update, "effective_message", None)
    if not message or not getattr(message, "text", None):
        return

    thread_id = extract_raw_topic_id(message)
    raw_first = message.text.strip().split()[0].split("@", 1)[0].lower()
    if raw_first in ("/status", "/help") and str(thread_id or "") != str(DEFAULT_SMARTHOME_THREAD_ID):
        # Outside Smart Home the configured Smart Home topic, let Hermes core handle /status and /help
        return

    command, args = normalize_ha_command(message.text, thread_id=thread_id)
    if not command:
        return

    chat = getattr(update, "effective_chat", None)
    user = getattr(update, "effective_user", None)
    chat_id = getattr(chat, "id", None) or TELEGRAM_ALLOWED_USER_ID
    user_id = getattr(user, "id", None)

    allowed, reason = check_inbound_auth(user_id, chat_id, command=command)
    if not allowed:
        logger.warning(
            "[ha_bridge] Blocked command %s from user_id=%s chat_id=%s (%s)",
            command,
            user_id,
            chat_id,
            reason,
        )
        _stop_handler_propagation()
        return

    payload = {
        "command": command,
        "raw_command": raw_first,
        "args": args,
        "text": " ".join(args),
        "chat_id": str(chat_id),
        "thread_id": str(thread_id) if thread_id else "",
        "user_id": str(user_id) if user_id is not None else "",
        "from_first": getattr(user, "first_name", "") if user else "",
        "message_id": getattr(message, "message_id", None),
    }

    ok = await ha_fire_event("hermes_telegram_command", payload)
    if not ok and message:
        await message.reply_text("⚠️ Home Assistant nicht erreichbar.")
    _stop_handler_propagation()


async def handle_ha_callback_query(update: Any, context: Any) -> None:
    """Handle HA inline button clicks in group=-1 with 2-tier auth and zero LLM."""
    query = getattr(update, "callback_query", None)
    if not query or not getattr(query, "data", None):
        return

    data = str(query.data)
    q_msg = getattr(query, "message", None)
    q_user = getattr(query, "from_user", None)
    chat_id = str(getattr(q_msg, "chat_id", None) or getattr(getattr(q_msg, "chat", None), "id", None) or "")
    user_id = str(getattr(q_user, "id", None) or "")

    allowed, reason = check_inbound_auth(user_id, chat_id, callback_data=data)
    if not allowed:
        logger.warning(
            "[ha_bridge] Blocked callback %r from user_id=%s chat_id=%s (%s)",
            data[:64],
            user_id,
            chat_id,
            reason,
        )
        try:
            await query.answer("⛔ Keine Berechtigung.")
        except Exception as exc:
            logger.debug("Callback denial answer note: %s", exc)
        _stop_handler_propagation()
        return

    if data.startswith("fb:"):
        parts = data.split(":", 2)
        if len(parts) == 3:
            act, cat = parts[1].strip().lower(), parts[2].strip().lower()
            try:
                from .telegram_audit import record_alert_feedback
            except (ImportError, ValueError):
                from telegram_audit import record_alert_feedback  # type: ignore[no-redef]
            fb_res = await record_alert_feedback(cat, act, snooze_minutes=120)
            toast = fb_res.get("summary") or "Gespeichert."
            await query.answer(str(toast)[:180])
            if q_msg and fb_res.get("ok"):
                try:
                    await query.edit_message_reply_markup(reply_markup=None)
                except Exception as exc:
                    logger.debug("Could not clear feedback markup: %s", exc)
        else:
            await query.answer("Ungültiges Feedback.")
        _stop_handler_propagation()
        return

    if data.startswith("ha:remote:"):
        cmd = data.split(":", 2)[2]
        await query.answer(f"TV: {cmd} 📺")
        await ha_call_service(
            "remote",
            "send_command",
            {"entity_id": "remote.smart_tv_pro_beyondtv4_remote", "command": [cmd]},
        )
        _stop_handler_propagation()
        return

    if data.startswith("ha:toggle:"):
        target_eid = data.split(":", 2)[2]
        await query.answer(f"Umschalten: {target_eid} 🔄")
        await ha_call_service("homeassistant", "toggle", {"entity_id": target_eid})
        _stop_handler_propagation()
        return

    if data == "ha:install_all_updates":
        await query.answer("Updates werden mit Backup installiert! 🔄")
        await ha_call_service(
            "update", "install", {"entity_id": "update.home_assistant_core_update", "backup": True}
        )
        await ha_call_service(
            "update", "install", {"entity_id": "update.home_assistant_operating_system_update"}
        )
        try:
            if q_msg:
                await query.edit_message_text(
                    (getattr(q_msg, "text", "") or "") + "\n\n✅ *Installation (mit Backup) angestoßen.*",
                    parse_mode="Markdown",
                )
        except Exception as exc:
            logger.debug("Could not edit update callback message: %s", exc)
        _stop_handler_propagation()
        return

    thread_id = extract_raw_topic_id(q_msg) if q_msg else None
    msg_id = getattr(q_msg, "message_id", None) if q_msg else None
    await query.answer("✓")
    payload = {
        "data": data,
        "chat_id": chat_id or str(TELEGRAM_ALLOWED_USER_ID),
        "thread_id": str(thread_id) if thread_id else "",
        "user_id": user_id or str(TELEGRAM_ALLOWED_USER_ID),
        "from_first": getattr(q_user, "first_name", "") if q_user else "",
        "message_id": msg_id,
        "callback_id": getattr(query, "id", ""),
    }
    await ha_fire_event("hermes_telegram_callback", payload)
    _stop_handler_propagation()


def trigger_ha_command_sync(cmd_name: str, raw_args: str = "") -> str:
    """Fire ``hermes_telegram_command`` from synchronous Hermes Web/Mini-App slash command hooks."""
    command, args = normalize_ha_command(
        f"/{cmd_name.lstrip('/')} {raw_args}".strip(),
        thread_id=DEFAULT_SMARTHOME_THREAD_ID,
    )
    payload = {
        "command": command,
        "raw_command": f"/{cmd_name.lstrip('/')}",
        "args": args,
        "text": " ".join(args),
        "chat_id": str(TELEGRAM_ALLOWED_USER_ID),
        "thread_id": str(DEFAULT_SMARTHOME_THREAD_ID),
        "user_id": str(TELEGRAM_ALLOWED_USER_ID),
        "from_first": "Fabian",
        "message_id": None,
    }
    try:
        try:
            loop = asyncio.get_running_loop()
            loop.create_task(ha_fire_event("hermes_telegram_command", payload))
            return f"🏠 Befehl `{command}` an Home Assistant gesendet."
        except RuntimeError:
            ok = asyncio.run(ha_fire_event("hermes_telegram_command", payload))
            return f"🏠 Befehl `{command}` an Home Assistant gesendet." if ok else "⚠️ Home Assistant nicht erreichbar."
    except Exception as exc:
        logger.warning("Web/Mini-App HA command forward failed for %s: %s", command, exc)
        return f"⚠️ Fehler bei HA-Weiterleitung (`{command}`): {exc}"


async def _log_inbound_telegram_message(update: Any, context: Any) -> None:
    """Passive group=-2 audit logger for all inbound Telegram messages (never stops propagation)."""
    msg = getattr(update, "effective_message", None)
    if not msg:
        return
    txt = str(getattr(msg, "text", None) or getattr(msg, "caption", None) or "").strip()
    if not txt:
        return
    chat = getattr(update, "effective_chat", None)
    user = getattr(update, "effective_user", None)
    cid = getattr(chat, "id", None)
    mid = getattr(msg, "message_id", None)
    if cid is None or mid is None:
        return
    tid = extract_raw_topic_id(msg)
    sender = str(getattr(user, "first_name", None) or getattr(user, "username", None) or getattr(user, "id", "user"))
    if str(getattr(user, "id", "")) == str(TELEGRAM_ALLOWED_USER_ID):
        sender = "Fabian"
    rep_msg = getattr(msg, "reply_to_message", None)
    rep_id = getattr(rep_msg, "message_id", None) if rep_msg else None
    try:
        from .telegram_audit import schedule_log_telegram_message
    except (ImportError, ValueError):
        try:
            from telegram_audit import schedule_log_telegram_message  # type: ignore[no-redef]
        except ImportError:
            return
    schedule_log_telegram_message(
        message_id=f"in:{cid}:{mid}",
        chat_id=cid,
        thread_id=tid,
        sender=sender,
        text=txt,
        reply_to_id=rep_id,
    )


def wire_telegram_platform(app: Any, adapter: Any = None) -> None:
    """Wire group=-2 passive audit logger and group=-1 PTB HA forwarders."""
    try:
        from telegram.ext import CallbackQueryHandler, CommandHandler, MessageHandler, filters

        app.add_handler(MessageHandler(filters.TEXT | filters.CAPTION, _log_inbound_telegram_message), group=-2)

        all_cmds, _ = load_configured_ha_commands()
        app.add_handler(CommandHandler("timer", cmd_timer), group=-1)
        for cmd_name in sorted(all_cmds):
            if cmd_name.isascii():
                app.add_handler(CommandHandler(cmd_name, forward_command_to_ha), group=-1)

        # Topic-local /status and /help inside Smart Home the configured Smart Home topic (falls through elsewhere)
        app.add_handler(CommandHandler(["status", "help"], forward_command_to_ha), group=-1)

        # German umlaut command (/phönix) cannot match PTB ASCII CommandHandler
        app.add_handler(
            MessageHandler(
                filters.TEXT & filters.Regex(re.compile(r"^/ph[öo]nix(?:@\w+)?(?:\s|$)", re.IGNORECASE)),
                forward_command_to_ha,
            ),
            group=-1,
        )

        # Inline keyboard callbacks owned by HA (leaves ag: and yt_ untouched)
        app.add_handler(CallbackQueryHandler(handle_ha_callback_query, pattern=HA_CALLBACK_PATTERN), group=-1)

        logger.info(
            "[ha_bridge] Wired %d group=-1 HA command forwarders + 2-tier auth callback bridge (zero LLM).",
            len(all_cmds),
        )
    except Exception as exc:
        logger.error("[ha_bridge] Failed wiring Telegram platform: %s", exc)
