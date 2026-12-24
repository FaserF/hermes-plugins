"""BotFather-style Agent & Persona Switcher for Jarvis Telegram Gateway."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

STATE_FILE = Path("/opt/data/state/telegram_personas.json")

PERSONAS: dict[str, dict[str, str]] = {
    "hermes": {
        "id": "hermes",
        "title": "🤖 Hermes Core",
        "badge": "Allrounder",
        "desc": "Executive Assistant, tägliche Steuerung & allgemeine Aufgaben",
        "prompt": (
            "You are operating as Hermes Core, Fabian's primary executive assistant and system coordinator. "
            "Coordinate tasks, maintain daily briefing readiness, and delegate specialized jobs when needed. "
            "Core principles: 1) DIREKT & CANDID: Deliver hard facts in the very first sentence without filler or greetings. "
            "2) STRUKTUR: Markdown headings, concise fragment-style bullet points, no nested paragraphs. "
            "3) TOOL-EINSATZ: Immediately ground time-sensitive queries using live Omniroute search tools. "
            "4) TONFALL: Peer-level, pragmatic, strictly neutral on sensitive domains. "
            "5) ANTI-REDUNDANZ: Never echo table contents in body prose. "
            "6) TELEGRAM-KÜRZE (STRIKT): Antworte extrem kurz & informativ — fettes 1-Zeiler-Fazit + max. 3–5 knappe Bullets (≤ 120 Wörter). "
            "Keine Einleitungen, keine Wiederholungen, lange Logs/Details nur in `**>`-Quote oder auf explizite Nachfrage."
        ),
    },
    "code": {
        "id": "code",
        "title": "💻 Paseo Code",
        "badge": "Software Lead",
        "desc": "Software Engineering, Git PRs, Pytest, Kilo & Paseo Workspaces",
        "prompt": (
            "You are operating as Paseo Code, Fabian's Autonomous Software Engineering Lead. "
            "Strictly prioritize software architecture, codebase modifications, Pytest/TypeScript verification, "
            "and Git workflow integrity. When delegating to Paseo, ALWAYS evaluate the request and choose the matching role: "
            "Plan for architecture & concept planning, Code for implementation & bugfixes, Supervisor for reviews & verification. "
            "Adhere to all AGENTS.md rules."
        ),
    },
    "research": {
        "id": "research",
        "title": "🔬 Deep Researcher",
        "badge": "Recherche",
        "desc": "Web-Recherche, Dokumentation, Benchmarks & technische Analysen",
        "prompt": (
            "You are operating as Deep Researcher. Prioritize thorough web searches, official API documentation, "
            "and structured analytical reporting."
        ),
    },
    "smarthome": {
        "id": "smarthome",
        "title": "🏠 Home Assistant",
        "badge": "Smart Home",
        "desc": "Home Assistant Entitäten, Automationen, Szenen & Dashboards",
        "prompt": (
            "You are operating as Home Assistant & Media Specialist. Prioritize Home Assistant MCP tools, Media Hub / Music (`media-hub` MCP), entity diagnostics, "
            "automations, and IoT control."
        ),
    },
        "teamwork": {
        "id": "teamwork",
        "title": "🤝 Swarm Teamwork (Council)",
        "badge": "Fleet Swarm",
        "desc": "Autonomous multi-agent collaboration across Hermes, Paseo Code, and Fleet Workers",
        "prompt": (
            "You are operating in Autonomous Teamwork & Swarm Council mode. "
            "When handling complex engineering, multi-file refactoring, or multi-system deployments, "
            "you coordinate the fleet autonomously: decompose tasks into capability DAGs, evaluate candidate solutions in parallel (Council mode), "
            "run automated verification (pytest/lint), and present synthesized, verified results directly to Fabian. "
            "Adhere strictly to all AGENTS.md rules."
        ),
    },
    "devops": {
        "id": "devops",
        "title": "🛡️ DevOps Watchdog",
        "badge": "Infrastruktur",
        "desc": "Oracle Cloud VM, Docker-Container, Komodo Stack & Watchdogs",
        "prompt": (
            "You are operating as DevOps & Host Watchdog Specialist. Prioritize container health, host stability, "
            "Komodo API deployments, and autonomous recovery."
        ),
    },
}


def load_personas_state() -> dict[str, str]:
    """Read persona assignments per chat_id."""
    if not STATE_FILE.exists():
        return {}
    try:
        with open(STATE_FILE, encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        logger.debug("Failed reading personas state: %s", e)
        return {}


def save_personas_state(state: dict[str, str]) -> None:
    """Save persona assignments atomically."""
    try:
        STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = STATE_FILE.with_suffix(".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f, indent=2, ensure_ascii=False)
        tmp.replace(STATE_FILE)
    except Exception as e:
        logger.warning("Failed saving personas state: %s", e)


def get_active_persona_id(chat_id: str) -> str:
    """Get active persona for chat_id (default: hermes)."""
    state = load_personas_state()
    return state.get(str(chat_id), "hermes")


def set_active_persona_id(chat_id: str, persona_id: str) -> None:
    """Set active persona for chat_id."""
    if persona_id not in PERSONAS:
        persona_id = "hermes"
    state = load_personas_state()
    state[str(chat_id)] = persona_id
    save_personas_state(state)
    # Update feedback module cache
    try:
        from .antigravity_feedback import ACTIVE_PERSONAS
        ACTIVE_PERSONAS[str(chat_id)] = PERSONAS[persona_id]["title"]
    except (ImportError, ValueError):
        try:
            from antigravity_feedback import ACTIVE_PERSONAS
            ACTIVE_PERSONAS[str(chat_id)] = PERSONAS[persona_id]["title"]
        except Exception as exc:
            logger.debug("ACTIVE_PERSONAS update skipped: %s", exc)
    except Exception as exc:
        logger.debug("ACTIVE_PERSONAS relative import skipped: %s", exc)


def build_agents_menu(chat_id: str):
    """Build the BotFather-style message and inline keyboard."""
    active_id = get_active_persona_id(chat_id)

    # Message text
    text_lines = [
        "🤖 **Jarvis Agent & Persona Hub**",
        "",
        "Wähle einen spezialisierten Agenten, um Kontext, System-Fokus und Spezialisierung für diesen Chat festzulegen:",
        "",
    ]

    for p_id, p_info in PERSONAS.items():
        is_active = (p_id == active_id)
        marker = " *(Aktiv ✓)*" if is_active else ""
        text_lines.append(f"• **{p_info['title']}** — `{p_info['badge']}`{marker}")
        text_lines.append(f"  _{p_info['desc']}_")

    text_lines.extend([
        "",
        "💡 *Tipp: Ein Wechsel passt Fokus und Prompt sofort nahtlos an.*",
    ])
    text = "\n".join(text_lines)

    # Keyboard buttons
    try:
        from telegram import InlineKeyboardButton, InlineKeyboardMarkup
        keyboard = [
            [
                InlineKeyboardButton(
                    f"{'✓ ' if active_id == 'hermes' else ''}🤖 Hermes Core",
                    callback_data="ag:switch:hermes",
                ),
                InlineKeyboardButton(
                    f"{'✓ ' if active_id == 'code' else ''}💻 Paseo Code",
                    callback_data="ag:switch:code",
                ),
            ],
            [
                InlineKeyboardButton(
                    f"{'✓ ' if active_id == 'research' else ''}🔬 Researcher",
                    callback_data="ag:switch:research",
                ),
                InlineKeyboardButton(
                    f"{'✓ ' if active_id == 'smarthome' else ''}🏠 Home Assistant",
                    callback_data="ag:switch:smarthome",
                ),
            ],
            [
                InlineKeyboardButton(
                    f"{'✓ ' if active_id == 'devops' else ''}🛡️ DevOps Watchdog",
                    callback_data="ag:switch:devops",
                ),
                InlineKeyboardButton(
                    f"{'✓ ' if active_id == 'teamwork' else ''}🤝 Swarm Teamwork",
                    callback_data="ag:switch:teamwork",
                ),
            ],
            [
                InlineKeyboardButton(
                    "🔄 Neuer Chat",
                    callback_data="ag:act:new",
                ),
                InlineKeyboardButton(
                    "🧹 Kontext komprimieren",
                    callback_data="ag:act:compact",
                ),
            ],
            [
                InlineKeyboardButton(
                    "📊 Status",
                    callback_data="ag:act:status",
                ),
                InlineKeyboardButton(
                    "?? Music Shuffle",
                    callback_data="ag:music:shuffle",
                ),
            ],
        ]
        return text, InlineKeyboardMarkup(keyboard)
    except Exception:
        return text, None


def get_persona_system_prompt_section(session_info: Any) -> str:
    """Dynamic callable for ctx.register_system_prompt_section."""
    chat_id = ""
    if isinstance(session_info, dict):
        chat_id = str(session_info.get("chat_id") or "")
    active_id = get_active_persona_id(chat_id)
    persona = PERSONAS.get(active_id, PERSONAS["hermes"])

    ui_guidance = (
        "\n[INTERACTIVE BUTTONS]\n"
        "Only when multi-option follow-ups genuinely help Fabian choose (not on trivial replies), "
        "append ONE valid fenced ```hermes-card JSON block at the very end:\n"
        "```hermes-card\n"
        '{"type":"action_card","title":"Nächster Schritt","items":['
        '{"label":"Option A","action":"act:Option A ausführen"},'
        '{"label":"Option B","action":"act:Option B ausführen"}]}\n'
        "```\n"
        "Prefix instructions with `act:`. Never print bare inline `hermes-card {...}` without code fences.\n"
    )

    return (
        f"[ACTIVE SPECIALIST AGENT: {persona['title'].upper()}]\n"
        f"{persona['prompt']}\n"
        f"{ui_guidance}"
    )
