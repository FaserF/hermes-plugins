"""Home Assistant Telegram Event Bridge (Group -1, 2-Tier Auth, Zero-LLM) for Hermes."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from typing import Any

try:
    from .ha_notify import (
        DEFAULT_SMARTHOME_THREAD_ID,
        TELEGRAM_ALLOWED_USER_ID,
        ha_call_service,
        ha_fire_event,
        ha_get_state,
        send_telegram_direct,
    )
    from .ha_notify_helpers import get_whitelisted_chat_ids, is_owner_user
except (ImportError, ValueError):
    from ha_notify import (  # type: ignore[no-redef]
        DEFAULT_SMARTHOME_THREAD_ID,
        TELEGRAM_ALLOWED_USER_ID,
        ha_call_service,
        ha_fire_event,
        ha_get_state,
        send_telegram_direct,
    )
    from ha_notify_helpers import get_whitelisted_chat_ids, is_owner_user  # type: ignore[no-redef]

try:
    from .telegram_router import extract_raw_topic_id
except (ImportError, ValueError):
    try:
        from telegram_router import extract_raw_topic_id  # type: ignore[no-redef]
    except ImportError:

        def extract_raw_topic_id(message: Any) -> int | None:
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


logger = logging.getLogger("hermes.plugins.ha_bridge")

ACTIVE_TIMERS: dict[str, dict[str, Any]] = {}
HA_COMMANDS_JSON_PATH = "/opt/data/ha_telegram_commands.json"

HA_FORWARDED_COMMANDS: tuple[str, ...] = (
    "ha",
    "ha_help",
    "ha_admin",
    "ha_status",
    "weather",
    "wetter",
    "phoenix",
    "findphone",
    "lostipad",
    "urgent",
    "klingel",
    "squash",
    "food",
    "foodv",
    "foodw",
    "foodyes",
    "foodno",
    "rebootha",
    "reboot",
    "updateha",
    "updateos",
    "updates",
    "id",
    "getid",
    "rollos",
    "licht",
    "pc",
    "sauger",
    "shisha",
    "kino",
    "matchday",
    "scan",
    "homeoffice",
    "office",
    "pendeln",
    "commute",
    "telegramno",
    "telegramwastedone",
    "telegramdustbindone",
    "telegramwasherdone",
    "telegrampouringdone",
    "agy_switch_oracle",
    "agy_switch_dell",
    "agy_switch_ha",
    "agy_switch",
    "agy_refresh",
    "agy_status",
    "agy_resume",
)

PUBLIC_HA_COMMANDS: frozenset[str] = frozenset(
    {
        "food",
        "foodv",
        "foodw",
        "foodyes",
        "foodno",
        "weather",
        "wetter",
        "squash",
        "phoenix",
        "phönix",
        "klingel",
        "urgent",
        "id",
        "getid",
    }
)

PUBLIC_HA_CALLBACK_RE = re.compile(r"^/(foodyes|foodno)$", re.IGNORECASE)
HA_CALLBACK_PATTERN = r"^(ha:|/|rolladen_|agy_|fb:)"
_COMMAND_ALIASES: dict[str, str] = {
    "/phönix": "/phoenix",
    "/wetter": "/weather",
}


def load_configured_ha_commands(json_path: str | None = None) -> tuple[set[str], set[str]]:
    """Return ``(all_ha_commands, public_ha_commands)`` merged with optional JSON config."""
    cmds = {c.lower() for c in HA_FORWARDED_COMMANDS}
    pub = set(PUBLIC_HA_COMMANDS)
    target_path = json_path or os.getenv("HA_TELEGRAM_COMMANDS_PATH", HA_COMMANDS_JSON_PATH)
    if target_path and os.path.isfile(target_path):
        try:
            with open(target_path, encoding="utf-8") as fh:
                cfg = json.load(fh)
            if isinstance(cfg, dict):
                for item in cfg.get("commands") or []:
                    clean = str(item).strip().lstrip("/").lower()
                    if clean and clean.isascii():
                        cmds.add(clean)
                for item in cfg.get("public_commands") or []:
                    clean = str(item).strip().lstrip("/").lower()
                    if clean:
                        pub.add(clean)
        except (OSError, ValueError) as exc:
            logger.warning("Failed reading %s: %s", target_path, exc)
    extra_env = os.getenv("HA_TELEGRAM_COMMANDS", "").strip()
    if extra_env:
        for item in extra_env.split(","):
            clean = item.strip().lstrip("/").lower()
            if clean and clean.isascii():
                cmds.add(clean)
    return cmds, pub


def check_inbound_auth(
    user_id: str | int | None,
    chat_id: str | int | None,
    *,
    command: str | None = None,
    callback_data: str | None = None,
    chat_map_path: str | None = None,
) -> tuple[bool, str]:
    """Enforce 2-Tier Telegram authorization for Home Assistant commands and callbacks.

    - Tier 1 (Owner): Full access to all commands, admin actions, and callbacks.
    - Tier 2 (Whitelisted external chats/users in ha_chat_map.json): ONLY non-admin
      PUBLIC_HA_COMMANDS and ^/(foodyes|foodno)$ callbacks.
    - Tier 3 (Any other user/chat): Denied immediately (logged, never hits HA or LLM).
    """
    uid = str(user_id or "").strip()
    cid = str(chat_id or "").strip()
    if is_owner_user(uid):
        return True, "owner"

    whitelisted = get_whitelisted_chat_ids(chat_map_path)
    is_whitelisted_peer = (cid in whitelisted) or (uid in whitelisted)
    if not is_whitelisted_peer:
        return False, "unauthorized_sender"

    _, public_cmds = load_configured_ha_commands()
    if command is not None:
        clean_cmd = command.strip().split()[0].split("@", 1)[0].lstrip("/").lower()
        if clean_cmd in public_cmds:
            return True, "whitelisted_public_command"
        return False, "owner_required_command"

    if callback_data is not None:
        if PUBLIC_HA_CALLBACK_RE.match(callback_data.strip()):
            return True, "whitelisted_public_callback"
        return False, "owner_required_callback"

    return False, "owner_required"


def normalize_ha_command(raw_text: str, thread_id: int | str | None = None) -> tuple[str, list[str]]:
    """Normalize a Telegram slash command string into ``(command, args)``.

    Supports ``/phönix`` -> ``/phoenix``, ``/wetter`` -> ``/weather``, ``/ha <subcmd> [args...]``,
    and topic-local ``/status`` / ``/help`` inside Smart Home the configured Smart Home topic.
    """
    parts = (raw_text or "").strip().split()
    if not parts:
        return "", []
    cmd = parts[0].split("@", 1)[0].strip().lower()
    if not cmd.startswith("/"):
        cmd = f"/{cmd}"
    cmd = _COMMAND_ALIASES.get(cmd, cmd)
    args = parts[1:]

    if cmd == "/ha" and args:
        sub = args[0].lstrip("/").lower()
        all_cmds, _ = load_configured_ha_commands()
        if sub in ("status", "help", "admin"):
            return f"/ha_{sub}", args[1:]
        sub_mapped = _COMMAND_ALIASES.get(f"/{sub}", f"/{sub}")
        if sub_mapped.lstrip("/") in all_cmds:
            return sub_mapped, args[1:]

    if str(thread_id or "") == str(DEFAULT_SMARTHOME_THREAD_ID) and cmd in ("/status", "/help"):
        return f"/ha_{cmd.lstrip('/')}", args

    return cmd, args


async def start_hermes_timer(
    duration_seconds: int,
    label: str,
    chat_id: str | int = TELEGRAM_ALLOWED_USER_ID,
    thread_id: int = DEFAULT_SMARTHOME_THREAD_ID,
) -> str:
    """Start an internal countdown timer with Telegram alert upon completion."""
    timer_id = f"timer_{int(time.time())}_{duration_seconds}"
    end_time = time.time() + duration_seconds

    async def _timer_worker() -> None:
        try:
            await asyncio.sleep(duration_seconds)
            alert_text = (
                f"⏱️ *Timer abgelaufen!* 🔔\n\n"
                f"Dein Timer *{label}* ({duration_seconds // 60} Min.) ist jetzt fertig!"
            )
            await send_telegram_direct(chat_id=chat_id, text=alert_text, thread_id=thread_id)
        except asyncio.CancelledError:
            raise
        finally:
            ACTIVE_TIMERS.pop(timer_id, None)

    task = asyncio.create_task(_timer_worker())
    ACTIVE_TIMERS[timer_id] = {"end_time": end_time, "label": label, "thread_id": thread_id, "task": task}
    return timer_id


async def get_all_timers_summary() -> str:
    """Collect status of all active HA and Hermes timers."""
    lines: list[str] = ["⏱️ *Aktuelle Timer & Gerätestatus:*", ""]
    has_active = False
    now = time.time()
    for _tid, tinfo in list(ACTIVE_TIMERS.items()):
        remaining = int(tinfo["end_time"] - now)
        if remaining > 0:
            mins, secs = divmod(remaining, 60)
            lines.append(f"• ⏳ *{tinfo['label']}*: noch `{mins:02d}:{secs:02d}`")
            has_active = True

    for entity_id, icon, label, suffix in (
        ("sensor.careli_maf05a_d482_left_time", "🍟", "Heißluftfritteuse", " Min."),
        ("sensor.chunmi_eh1_f9ef_left_time", "🍚", "Reiskocher", " Min."),
        ("timer.kohleanzunder", "💨", "Shisha-Kohleanzünder", ""),
    ):
        state = await ha_get_state(entity_id)
        val = str(state.get("state", "")).strip() if state else ""
        if val not in ("", "0", "00:00", "idle", "unknown", "unavailable", "Inaktiv", "None"):
            lines.append(f"• {icon} *{label}*: `{val}{suffix}`")
            has_active = True

    if not has_active:
        lines.append("Aktuell laufen *keine aktiven Timer* oder Küchengeräte.")
    return "\n".join(lines)

if __package__:
    from .ha_bridge_handlers import (
        _log_inbound_telegram_message,
        _stop_handler_propagation,
        cmd_timer,
        forward_command_to_ha,
        handle_ha_callback_query,
        trigger_ha_command_sync,
        wire_telegram_platform,
    )
else:
    from ha_bridge_handlers import (  # type: ignore[no-redef]
        _log_inbound_telegram_message,
        _stop_handler_propagation,
        cmd_timer,
        forward_command_to_ha,
        handle_ha_callback_query,
        trigger_ha_command_sync,
        wire_telegram_platform,
    )
