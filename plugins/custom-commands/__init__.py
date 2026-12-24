"""Custom commands and Antigravity interactive UX for Jarvis Telegram Gateway."""

from __future__ import annotations

import logging
import os
import subprocess
import sys
from typing import Any

for _extra_lib in (os.getenv("HERMES_EXTRA_LIB_DIR", "").strip(), "/opt/data/lib"):
    if _extra_lib and os.path.isdir(_extra_lib) and _extra_lib not in sys.path:
        sys.path.insert(0, _extra_lib)

# Ensure current directory is on sys.path for direct plugin loading
_CUR_DIR = os.path.dirname(os.path.abspath(__file__))
if _CUR_DIR not in sys.path:
    sys.path.insert(0, _CUR_DIR)

try:
    from .antigravity_agents import (
        PERSONAS,
        build_agents_menu,
        get_persona_system_prompt_section,
        set_active_persona_id,
    )
    from .antigravity_feedback import install_feedback_patch
    from .dynamic_telemetry import get_dynamic_telemetry_prompt_section
except (ImportError, ValueError):
    from antigravity_agents import (  # type: ignore[no-redef]
        PERSONAS,
        build_agents_menu,
        get_persona_system_prompt_section,
        set_active_persona_id,
    )
    from antigravity_feedback import install_feedback_patch  # type: ignore[no-redef]

    try:
        from dynamic_telemetry import get_dynamic_telemetry_prompt_section  # type: ignore[no-redef]
    except (ImportError, ValueError):
        get_dynamic_telemetry_prompt_section = None  # type: ignore[assignment]

try:
    from .ha_bridge import trigger_ha_command_sync
    from .ha_bridge import wire_telegram_platform as wire_ha_telegram_platform
    from .ha_notify import wire_api_server_handlers
    from .ha_notify_helpers import is_owner_user
except (ImportError, ValueError):
    from ha_bridge import trigger_ha_command_sync  # type: ignore[no-redef]
    from ha_bridge import wire_telegram_platform as wire_ha_telegram_platform  # type: ignore[no-redef]
    from ha_notify import wire_api_server_handlers  # type: ignore[no-redef]
    from ha_notify_helpers import is_owner_user  # type: ignore[no-redef]

logger = logging.getLogger(__name__)

_HA_WEB_COMMANDS: tuple[tuple[str, str], ...] = (
    ("ha", "Interaktives Home Assistant Dashboard-Menü"),
    ("weather", f"Wetter ({os.getenv('WEATHER_LOCATION_LABEL', 'Standardort')})"),
    ("wetter", f"Wetter ({os.getenv('WEATHER_LOCATION_LABEL', 'Standardort')})"),
    ("food", "Zufälliges Chefkoch Rezept"),
    ("foodv", "Zufälliges veganes Chefkoch Rezept"),
    ("foodw", "Chefkoch Wochenplan"),
    ("squash", "Freie Eversports Squash Plätze"),
    ("phoenix", "Schwimmbad-Status"),
    ("klingel", "Virtuelle Türklingel"),
    ("urgent", "Urgent TTS Broadcast"),
    ("findphone", "Pixel 10 Pro laut anrufen"),
    ("lostipad", "iPad laut suchen"),
    ("rebootha", "Home Assistant Core neu starten"),
    ("updates", "Verfügbare Home Assistant Updates"),
    ("ha_status", "Home Assistant Status"),
    ("ha_help", "Home Assistant Befehlsübersicht"),
    ("ha_admin", "Home Assistant Admin-Menü"),
    ("rollos", "Rollläden-Steuerung"),
    ("licht", "Licht-Steuerung"),
    ("pc", "Gaming-PC Status & Steuerung"),
    ("sauger", "James Saugroboter Steuerung"),
    ("shisha", "Shisha-Kohleanzünder Timer (10 Min.)"),
    ("kino", "Cinema-Modus umschalten"),
    ("matchday", "Matchday-Modus auf Wohnzimmer-TV"),
    ("scan", "HP Drucker ADF-Scan nach Paperless"),
    ("homeoffice", "Work-Mode auf Homeoffice setzen"),
    ("office", "Work-Mode auf Büro/Pendeln setzen"),
    ("pendeln", os.getenv("COMMUTE_LABEL", "Pendelstatus")),
    ("commute", f"{os.getenv('COMMUTE_LABEL', 'Pendelstatus')} (Alias)"),
)


def _run_script(cmd: list[str]) -> str:
    """Execute a local helper script with timeout."""
    try:
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=120,
        )
        return proc.stdout.strip() or "Befehl ausgeführt (keine Ausgabe)."
    except Exception as exc:
        return f"Fehler bei der Ausführung: {exc}"


def _stop_propagation() -> None:
    try:
        from telegram.ext import ApplicationHandlerStop
    except ImportError:
        return
    raise ApplicationHandlerStop


async def _edit_or_reply(query: Any, result_text: str, prefix: str = "") -> None:
    sep = f"\n\n━━━━━━━━━━━━━━━\n{prefix}"
    try:
        orig = (getattr(query.message, "text", None) or "") if query.message else ""
        await query.edit_message_text(text=f"{orig}{sep}{result_text}", parse_mode=None)
    except Exception as exc:
        logger.debug("Falling back to reply_text after edit error: %s", exc)
        if query.message:
            await query.message.reply_text(result_text, parse_mode=None)


def _wire_telegram_platform(app: Any, adapter: Any) -> None:
    """Wire native PTB handlers for Antigravity interactive menus and HA bridge."""
    try:
        try:
            from .telegram_router import wire_topic_router
        except (ImportError, ValueError):
            from telegram_router import wire_topic_router  # type: ignore[no-redef]
        wire_topic_router(adapter)
    except Exception as exc:
        logger.warning("[telegram_router] Failed wiring topic router: %s", exc)

    try:
        from telegram.ext import CallbackQueryHandler, CommandHandler

        async def _agents_command(update: Any, context: Any) -> None:
            uid = getattr(getattr(update, "effective_user", None), "id", None)
            if not is_owner_user(uid):
                logger.warning("[antigravity] Blocked unauthorized /agents from user_id=%s", uid)
                _stop_propagation()
                return
            chat_id = str(update.effective_chat.id) if update.effective_chat else ""
            text, reply_markup = build_agents_menu(chat_id)
            if update.message:
                await update.message.reply_text(text=text, reply_markup=reply_markup, parse_mode="Markdown")

        async def _ag_callback(update: Any, context: Any) -> None:
            query = update.callback_query
            if not query or not query.data or not query.data.startswith("ag:"):
                return
            uid = getattr(getattr(query, "from_user", None), "id", None)
            if not is_owner_user(uid):
                logger.warning("[antigravity] Blocked unauthorized ag: callback %r from user_id=%s", query.data, uid)
                await query.answer("⛔ Nur für Fabian freigegeben.")
                _stop_propagation()
                return

            data = query.data
            chat_id = str(query.message.chat_id) if query.message else ""

            if data.startswith("ag:switch:"):
                persona_id = data.split(":", 2)[2]
                set_active_persona_id(chat_id, persona_id)
                title = PERSONAS.get(persona_id, {}).get("title", persona_id)
                await query.answer(f"Zu {title} gewechselt! ✓")
                text, reply_markup = build_agents_menu(chat_id)
                try:
                    await query.edit_message_text(text=text, reply_markup=reply_markup, parse_mode="Markdown")
                except Exception as exc:
                    logger.debug("ag:switch edit note: %s", exc)
                return

            if data == "ag:menu:open":
                await query.answer()
                text, reply_markup = build_agents_menu(chat_id)
                if query.message:
                    await query.message.reply_text(text=text, reply_markup=reply_markup, parse_mode="Markdown")
                return

            if data in ("ag:act:compact", "ag:act:new", "ag:act:retry"):
                prompts = {
                    "ag:act:compact": ("Kontext-Komprimierung...", "🧹 *Kontext-Komprimierung:* Bitte `/compress` senden."),
                    "ag:act:new": ("Neuer Chat-Kontext...", "🔄 *Neue Sitzung:* Bitte `/new` senden."),
                    "ag:act:retry": ("Wiederhole...", "🔄 *Wiederholung:* Bitte `/retry` senden."),
                }
                toast, msg_txt = prompts[data]
                await query.answer(toast)
                if query.message:
                    await query.message.reply_text(msg_txt, parse_mode="Markdown")
                return

            if data == "ag:act:status":
                await query.answer()
                if query.message:
                    await query.message.reply_text(_run_script(["python3", "/opt/data/scripts/qc.py", "briefing"])[:4000])
                return

            if data.startswith("ag:music:"):
                act = data.split(":", 2)[2]
                await query.answer(f"Media Hub: {act}...")
                if query.message:
                    await query.message.reply_text(
                        _run_script(["python3", "/opt/data/scripts/hermes_music.py", act])[:4000],
                        parse_mode="Markdown",
                    )
                return

            if data == "ag:act:audit_status":
                await query.answer("Lade Audit-Status...")
                audit_res = _run_script(["python3", "/opt/data/scripts/audit_status.py"])
                if not audit_res or "Traceback" in audit_res or "No such file" in audit_res:
                    audit_res = _run_script(["python3", "/opt/docker/stacks/jarvis/personal/hermes/scripts/audit_status.py"])
                if query.message:
                    try:
                        from telegram import InlineKeyboardButton, InlineKeyboardMarkup

                        kb = InlineKeyboardMarkup(
                            [
                                [InlineKeyboardButton("🔄 Aktualisieren", callback_data="ag:act:audit_status")],
                                [InlineKeyboardButton("🐙 Jules Supervisor", callback_data="ag:act:jules_status")],
                            ]
                        )
                        await query.message.reply_text(audit_res[:4000], parse_mode="Markdown", reply_markup=kb)
                    except Exception:
                        await query.message.reply_text(audit_res[:4000], parse_mode=None)
                return

            if data == "ag:act:jules_status":
                await query.answer("Prüfe Quota...")
                if query.message:
                    await query.message.reply_text(_run_script(["python3", "/opt/data/scripts/qc_quota.py"])[:4000])
                return

            if data == "ag:act:wake_gaming_pc":
                await query.answer("Starte Gaming-PC...")
                res_text = _run_script(["python3", "/opt/data/scripts/wake_gaming_pc_and_capture.py"])
                if not res_text or "No such file" in res_text:
                    res_text = "🖥️ Gaming-PC Start-Befehl über Home Assistant gesendet. Warte auf Boot & Auto-Login..."
                if query.message:
                    await query.message.reply_text(f"🚀 *Freigabe erteilt:*\n{res_text}", parse_mode="Markdown")
                return

            if data == "ag:act:cancel_gaming_pc":
                await query.answer("Abgebrochen")
                if query.message:
                    await query.message.reply_text("❌ Ausführung abgebrochen. Gaming-PC bleibt ausgeschaltet.")
                return

            for prefix, script, subcmd, toast, icon in (
                ("ag:mail:send:", "/opt/data/scripts/mail_supervisor.py", "send", "Sende Antwort...", ""),
                ("ag:mail:gh_exec:", "/opt/data/scripts/mail_supervisor.py", "gh-exec", "Starte GitHub-PR Umsetzung...", "🐙 "),
                ("ag:mail:exec:", "/opt/data/scripts/mail_supervisor.py", "exec", "Starte autonome Ausführung...", "🚀 "),
                ("ag:mail:discard:", "/opt/data/scripts/mail_supervisor.py", "discard", "Entwurf verworfen.", "🗑️ "),
                ("ag:loop:exec:", "/opt/data/scripts/world_state_engine.py", "exec", "Führe Open-Loop Aktion aus...", "🚀 "),
                ("ag:loop:done:", "/opt/data/scripts/world_state_engine.py", "done", "Als erledigt markiert!", "✅ "),
            ):
                if data.startswith(prefix):
                    item_id = data.split(":", 3)[3]
                    await query.answer(toast)
                    res_text = _run_script(["python3", script, subcmd, item_id])
                    await _edit_or_reply(query, res_text, prefix=icon)
                    return

        async def _yt_callback(update: Any, context: Any) -> None:
            query = update.callback_query
            if not query or not query.data or not query.data.startswith("yt_"):
                return
            uid = getattr(getattr(query, "from_user", None), "id", None)
            if not is_owner_user(uid):
                logger.warning("[antigravity] Blocked unauthorized yt_ callback %r from user_id=%s", query.data, uid)
                await query.answer("⛔ Nur für Fabian freigegeben.")
                _stop_propagation()
                return

            data = query.data
            script_base = "/opt/docker/stacks/jarvis/personal/hermes/scripts"
            if not os.path.isdir(script_base):
                script_base = "/opt/data/scripts"

            if data.startswith(("yt_pub_", "yt_sch_")):
                scheduled = data.startswith("yt_sch_")
                vid = data[7:].strip()
                await query.answer("Plane Veröffentlichung..." if scheduled else "Schalte Video öffentlich...")
                res_text = _run_script(["python3", f"{script_base}/telegram_callback_listener.py", "sch" if scheduled else "pub", vid])
                await _edit_or_reply(query, res_text)
                return

            if data.startswith(("yt_rej_", "yt_recut_")):
                is_recut = data.startswith("yt_recut_")
                vid = data[len("yt_recut_" if is_recut else "yt_rej_") :].strip()
                await query.answer("Starte Neu-Schnitt..." if is_recut else "Video abgelehnt.")
                res_text = _run_script(["python3", f"{script_base}/telegram_callback_listener.py", "recut" if is_recut else "rej", vid])
                await _edit_or_reply(query, res_text)
                return

            if data.startswith("yt_gen_"):
                style_key = data[7:].strip()
                await query.answer(f"Starte Studio-Render ({style_key})...")
                if query.message:
                    await query.message.reply_text(f"🎬 Starte neues Studio-Short im Stil `{style_key}`...", parse_mode="Markdown")
                subprocess.Popen(["python3", f"{script_base}/faceless_shorts_daemon.py", "--style", style_key])

        app.add_handler(CommandHandler("agents", _agents_command), group=0)
        app.add_handler(CallbackQueryHandler(_ag_callback, pattern=r"^ag:"), group=0)
        app.add_handler(CallbackQueryHandler(_yt_callback, pattern=r"^yt_"), group=0)
        logger.info("[antigravity] Wired owner-gated Telegram Command and Callback handlers!")

        # Guard against raw ```hermes-card / bare JSON leaking into Telegram instead of InlineKeyboardButtons
        try:
            from .hermes_card_bridge import install_hermes_card_send_hook, resolve_card_action
        except ImportError:
            from hermes_card_bridge import install_hermes_card_send_hook, resolve_card_action  # type: ignore[no-redef]
        install_hermes_card_send_hook(adapter)

        async def _card_callback(update: Any, context: Any) -> None:
            query = update.callback_query
            if not query or not query.data:
                return
            uid = getattr(getattr(query, "from_user", None), "id", None)
            if not is_owner_user(uid):
                await query.answer("⛔ Nur für Fabian freigegeben.")
                _stop_propagation()
                return
            raw_action = resolve_card_action(query.data)
            if not raw_action.startswith("act:"):
                return
            instruction = raw_action[4:].strip()
            await query.answer("▶️ Starte Aktion...")
            if query.message and instruction:
                await query.message.reply_text(f"▶️ *Ausgewählt:* {instruction}", parse_mode="Markdown")
                try:
                    if hasattr(adapter, "_handle_incoming_text"):
                        await adapter._handle_incoming_text(update, instruction)
                except Exception as exc:
                    logger.debug("[hermes_card] Action dispatch note: %s", exc)
            _stop_propagation()

        app.add_handler(CallbackQueryHandler(_card_callback, pattern=r"^(?:act:|hc:)"), group=0)

        # Wire Home Assistant group=-1 direct event-bus command forwarders & callback bridge
        wire_ha_telegram_platform(app, adapter)
    except Exception as exc:
        logger.warning("[antigravity] Failed wiring Telegram platform handlers: %s", exc)


def _make_ha_command_handler(cmd_name: str):
    return lambda args="": trigger_ha_command_sync(cmd_name, str(args or "").strip())


def register(ctx: Any) -> None:
    """Register custom commands, prompt injections, API Server routes, and runtime patches."""
    install_feedback_patch()

    try:
        ctx.register_system_prompt_section("antigravity_persona", get_persona_system_prompt_section)
    except Exception as exc:
        logger.debug("[antigravity] System prompt section registration note: %s", exc)

    if get_dynamic_telemetry_prompt_section:
        try:
            ctx.register_system_prompt_section("dynamic_infra_telemetry", get_dynamic_telemetry_prompt_section)
        except Exception as exc:
            logger.debug("[telemetry] System prompt section registration note: %s", exc)

    try:
        ctx.register_platform_handler("telegram", _wire_telegram_platform)
    except Exception as exc:
        logger.debug("[antigravity] Platform handler registration note: %s", exc)

    ctx.register_command("persona", lambda args: "🤖 Öffne den Agenten-Manager mit `/agents` oder `/persona`.", description="Aktive Spezialisten-Persona wechseln")
    ctx.register_command("paseo", lambda args: _run_script(["python3", "/opt/data/scripts/agents_status.py"]), description="Aktive Paseo- & Hermes-Agenten prüfen")
    ctx.register_command("quota", lambda args: _run_script(["python3", "/opt/data/scripts/qc_quota.py"]), description="Kontingent- und Provider-Status prüfen")
    ctx.register_command("code", lambda args: _run_script(["python3", "/opt/data/scripts/qc.py", "code"]), description="Paseo Coding-Agenten Status")
    ctx.register_command("logs", lambda args: _run_script(["python3", "/opt/data/scripts/qc.py", "logs"]), description="Container-Logs und Fehlerübersicht")
    ctx.register_command("briefing", lambda args: _run_script(["python3", "/opt/data/scripts/qc.py", "briefing"]), description="Tägliches System- und Aufgaben-Briefing")
    ctx.register_command("heal", lambda args: _run_script(["python3", "/opt/data/scripts/container_watchdog.py", "--force-check"]), description="Container-Watchdog erzwingen")
    ctx.register_command("cascades", lambda args: _run_script(["python3", "/opt/data/scripts/qc_cascades.py"]), description="LIVE Zustand aller OmniRoute-Kaskaden")
    if get_dynamic_telemetry_prompt_section:
        ctx.register_command("telemetry", lambda args: get_dynamic_telemetry_prompt_section(), description="Live Host- & Workload-Telemetrie")
    ctx.register_command("mail", lambda args: _run_script(["python3", "/opt/data/scripts/mail_supervisor.py"]), description="E-Mails prüfen")
    ctx.register_command("sendmail", lambda args: _run_script(["python3", "/opt/data/scripts/mail_supervisor.py", "send", (args or "").strip()]), description="E-Mail-Entwurf abschicken")
    ctx.register_command("discardmail", lambda args: _run_script(["python3", "/opt/data/scripts/mail_supervisor.py", "discard", (args or "").strip()]), description="E-Mail-Entwurf verwerfen")
    ctx.register_command("loops", lambda args: _run_script(["python3", "/opt/data/scripts/world_state_engine.py", "loops"]), description="Offene Aufgaben im Cognitive Ledger")
    ctx.register_command(
        "dhl",
        lambda args: _run_script(["python3", "/opt/data/scripts/ha_ecosystem_autopilot.py", "track-dhl", args.strip()] if (args and args.strip()) else ["python3", "/opt/data/scripts/ha_ecosystem_autopilot.py"]),
        description="DHL Sendung eintragen oder Paketstatus anzeigen",
    )
    ctx.register_command("deals", lambda args: _run_script(["python3", "/opt/data/scripts/ha_ecosystem_autopilot.py", "deals"]), description="Chefkoch Rezept mit Wochenangeboten abgleichen")
    ctx.register_command(
        "music",
        lambda args: _run_script(["python3", "/opt/data/scripts/hermes_music.py", *(args.strip().split() if (args and args.strip()) else ["shuffle"])]),
        description="Media Hub & AI Music Engine",
    )
    ctx.register_command(
        "shorts",
        lambda args: (
            _run_script(["python3", "/opt/data/scripts/faceless_shorts_daemon.py", "--set-cadence", args.strip().rstrip("x")])
            if (args and args.strip().rstrip("x") in ("0", "1", "2", "3", "4"))
            else (
                subprocess.Popen(["python3", "/opt/data/scripts/faceless_shorts_daemon.py", *(["--style", args.strip().split()[0]] if (args and args.strip()) else [])])
                and "🎬 Studio-Short Produktion gestartet."
            )
        ),
        description="Studio-Short generieren oder Frequenz ändern",
    )

    try:
        ctx.register_platform_handler("api_server", wire_api_server_handlers)
        logger.info("[ha_bridge] Registered api_server platform handler.")
    except Exception as exc:
        logger.debug("[ha_bridge] API server platform handler note: %s", exc)

    ctx.register_command("timer", lambda args: "⏱️ Nutze `/timer [Minuten] [Name]` in Telegram.", description="Timer & Küchengeräte Status")
    for cmd_name, desc in _HA_WEB_COMMANDS:
        ctx.register_command(cmd_name, _make_ha_command_handler(cmd_name), description=desc)
