"""Antigravity-style single-bubble live feedback and action buttons for Telegram."""

from __future__ import annotations

import logging
import re

logger = logging.getLogger("hermes_plugins.custom_commands.antigravity_feedback")

# State cache for active persona per chat
ACTIVE_PERSONAS: dict[str, str] = {}

# Matches MemoryManager.describe_recall() output (single/plural/generic & multi-provider lines)
_RECALL_LINE_RE = re.compile(
    r"(?:🧠|\U0001f9e0)?\s*[^\n—–-]*?\s*[—–-]\s*recalled\s+(?:(\d+)\s+memor(?:y|ies)|relevant\s+memor(?:y|ies))",
    re.IGNORECASE,
)
_RECALL_LEGACY_RE = re.compile(r"pgvector\+graph\s*[—–-]\s*recalled\s+(\d+)\s+memor", re.IGNORECASE)
_SHELL_NOISE_RE = re.compile(
    r"^(?:\s*(?:set\s+-[a-z]+|export\s+\w+=[^\s;\n]+|cd\s+[^;&\n]+|echo\s+(?:\"[^\"]*\"|'[^']*'|[^;&\n]*))\s*(?:;|&&|\n)+\s*)+",
    re.IGNORECASE,
)
_DOMAIN_RE = re.compile(r"^https?://(?:www\.)?([^/?#\s]+)", re.IGNORECASE)


def _extract_domain(url: str) -> str:
    m = _DOMAIN_RE.match((url or "").strip())
    return m.group(1) if m else ""


def _basename(path: str) -> str:
    return (path or "").replace("\\", "/").rstrip("/").split("/")[-1]


def parse_recall_note(text: str) -> str:
    """Convert a raw MemoryManager recall banner into a compact German status line."""
    raw = str(text or "").strip()
    if not raw:
        return ""
    m = _RECALL_LINE_RE.search(raw) or _RECALL_LEGACY_RE.search(raw)
    if not m:
        return ""
    cnt_str = m.group(1) if m.lastindex and m.group(1) else ""
    if cnt_str:
        cnt = int(cnt_str)
        if cnt == 1:
            return "1 Erinnerung geladen"
        if cnt > 1:
            return f"{cnt} Erinnerungen geladen"
    return "Relevante Erinnerungen geladen"


def is_recall_status_text(text: str) -> bool:
    """Return True if *text* is a standalone memory recall status line."""
    return bool(parse_recall_note(text))


def _sanitize_step(text: str) -> str:
    """Keep steps concise and safe inside Telegram Markdown without destroying filenames."""
    s = (text or "").replace("\r", " ").replace("\n", " ").strip()
    s = re.sub(r"^[>•✓⏳⚙️✅⚡🧠\s]+", "", s).strip()
    # Strip raw markdown control delimiters (we render plain step text so '_' in filenames stays intact)
    s = s.replace("`", "").replace("*", "").replace("[", "(").replace("]", ")")
    s = re.sub(r"\s+", " ", s).strip()
    if s.count('"') % 2 == 1:
        s = s.replace('"', "")
    if s.count("'") % 2 == 1:
        s = s.replace("'", "")
    if len(s) > 72:
        s = s[:69].rstrip() + "…"
    return s


def _summarize_terminal_command(cmd: str) -> str:
    """Turn noisy shell commands (with echo/cd prefixes) into clean readable labels."""
    raw = (cmd or "").strip()
    if not raw:
        return "Shell-Befehl"
    first_line = raw.splitlines()[0].strip()
    cleaned = _SHELL_NOISE_RE.sub("", raw).strip()
    cleaned = cleaned.splitlines()[0].strip() if cleaned else first_line

    checks = [
        (("git status",), "Git-Status prüfen"),
        (("git diff",), "Git-Diff prüfen"),
        (("git log",), "Git-Verlauf prüfen"),
        (("git commit", "git push"), "Git-Änderungen veröffentlichen"),
        (("git worktree",), "Git-Worktree verwalten"),
        (("pytest", "npm test", "dotnet test"), "Tests ausführen"),
        (("docker ps", "docker inspect", "docker-compose", "compose"), "Docker-Container prüfen"),
        (("docker logs",), "Container-Logs prüfen"),
        (("docker exec",), "Befehl im Container ausführen"),
        (("gh run",), "GitHub-Actions prüfen"),
        (("gh release",), "GitHub-Release prüfen"),
        (("gh api",), "GitHub-API abfragen"),
        (("qc.py", "agents_status.py"), "System- & Agenten-Status prüfen"),
        (("container_watchdog.py",), "Container-Watchdog ausführen"),
        (("md5sum", "sha256sum"), "Prüfsumme verifizieren"),
    ]
    lower = cleaned.lower()
    for needles, label in checks:
        if any(n in lower for n in needles):
            return label

    head = cleaned.split()[0].split("/")[-1].lower() if cleaned.split() else ""
    if head in ("ls", "stat"):
        return "Dateien prüfen"
    if head in ("grep", "rg"):
        return "Dateien durchsuchen"
    if head == "cat":
        return "Datei lesen"
    if head == "diff":
        return "Dateien vergleichen"
    if head in ("curl", "wget"):
        return "HTTP-Anfrage senden"
    if head in ("python", "python3"):
        return "Python-Skript ausführen"
    if head == "cp" or head == "mv" or head == "install":
        return "Dateien aktualisieren"
    if head == "systemctl":
        return "Systemdienst prüfen"

    preview = cleaned[:40].rstrip() + "…" if len(cleaned) > 42 else cleaned
    return f"Ausführen: {preview}"


def clean_tool_action(tool_name: str, args: dict | None, preview: str | None = None) -> str:
    """Format a tool invocation into a concise, readable action phrase."""
    args = args or {}
    name = (tool_name or "").lower()

    # Drop interim commentary / text streaming chunks so they don't pollute the working bubble
    if name in ("text", "commentary", "interim", "response", "delta") or (preview and preview.strip().startswith("💬")):
        return ""

    # Subagent Delegation & Tasks
    if name in ("delegate_task", "delegate"):
        tasks = args.get("tasks")
        if isinstance(tasks, list) and tasks:
            if len(tasks) == 1:
                t0 = tasks[0] if isinstance(tasks[0], dict) else {}
                goal = str(t0.get("goal") or "").strip()
                match = re.search(r"\[(infra-ops|code-architect|smarthome-media|comms-office|qa-inspector|[a-zA-Z0-9_-]+)\]", goal)
                emp = f"({match.group(1)})" if match else "Subagent"
                clean_goal = re.sub(r"^\[.*?\]\s*", "", goal).strip()
                if len(clean_goal) > 30:
                    clean_goal = clean_goal[:27].rstrip() + "…"
                return f"Delegiere an {emp}: {clean_goal}" if clean_goal else f"Delegiere an {emp}"
            emp_list = []
            for t in tasks[:3]:
                if isinstance(t, dict):
                    m = re.search(r"\[([a-zA-Z0-9_-]+)\]", str(t.get("goal") or ""))
                    if m:
                        emp_list.append(m.group(1))
            summary = ", ".join(emp_list) if emp_list else f"{len(tasks)} Worker"
            return f"Starte {len(tasks)} Subagenten ({summary})"
        action = str(args.get("action") or "").strip()
        return f"Verwalte Subagenten: {action}" if action else "Delegiere Aufgabe"

    # Subagent Progress & Lifecycle Relay
    if name.startswith("delegate.") or name.startswith("subagent."):
        evt = name.split(".", 1)[-1].replace("_", " ")
        prev = (preview or "").strip()
        match = re.search(r"\[(infra-ops|code-architect|smarthome-media|comms-office|qa-inspector|[a-zA-Z0-9_-]+)\]", prev)
        emp = f"{match.group(1)}: " if match else ""
        clean_prev = re.sub(r"^\[.*?\]\s*", "", prev).strip()
        if len(clean_prev) > 32:
            clean_prev = clean_prev[:29].rstrip() + "…"
        return f"{emp}{clean_prev}" if clean_prev else f"Subagent {evt}"

    # Paseo Coding Agents
    if "paseo" in name or str(args.get("server") or "").lower() == "paseo" or "create_agent" in name:
        mode = str(args.get("role") or args.get("modeId") or (args.get("settings") or {}).get("modeId") or "Code").capitalize()
        repo = str(args.get("repo") or (args.get("labels") or {}).get("repo") or "").strip()
        if not repo:
            prompt = str(args.get("prompt") or "")
            match = re.search(r"(?:repo|repository|in)\s+([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+|[A-Za-z0-9_.-]+)", prompt)
            if match:
                repo = match.group(1)
        return f"Paseo ({mode}): {repo}" if repo else f"Starte Paseo ({mode})"

    # Google Jules
    if "jules" in name or "google-jules" in name:
        return "Starte Google Jules Session"

    # Smart MCPHub wrapper (unwrap inner toolName / queries)
    if "mcphub_smart__" in name:
        op = name.split("mcphub_smart__")[-1]
        if op == "call_tool":
            inner = str(args.get("toolName") or "").strip()
            inner_args = args.get("arguments") if isinstance(args.get("arguments"), dict) else {}
            if inner:
                return clean_tool_action(inner, inner_args)
            return "MCP-Tool aufrufen"
        if op == "search_tools":
            return "Suche passendes MCP-Tool"
        if op == "describe_tool":
            inner = str(args.get("toolName") or "").strip()
            return f"Prüfe MCP-Schema: {inner}" if inner else "Prüfe MCP-Schema"

    # Home Assistant
    if name.startswith("ha_") or "home_assistant" in name or "homeassistant" in name:
        svc = name.replace("ha_", "").replace("_", " ")
        ent = str(args.get("entity_id") or "").strip()
        return f"HA: {svc} ({ent})" if ent else f"HA: {svc}"

    # Komodo Core Ops
    if "komodo" in name or name in ("listallcontainers", "getcontainerlog", "deploystack", "restartcontainer", "getsystemstats"):
        target = str(args.get("stack") or args.get("container") or "").strip()
        op = name.split("__")[-1].replace("komodo-", "").replace("komodo_", "")
        if "list" in op.lower():
            return "Komodo: Container prüfen"
        if "stats" in op.lower():
            return "Komodo: Host-Telemetrie prüfen"
        if "container_action" in op.lower():
            act = str(args.get("action") or "action").strip()
            return f"Komodo: {act} ({target})" if target else f"Komodo: {act}"
        return f"Komodo: {op} ({target})" if target else f"Komodo: {op}"

    # ShieldDNS
    if "shielddns" in name or name in ("get_stats", "search_domain_status", "toggle_global_filtering"):
        op = name.split("__")[-1]
        if op == "get_stats":
            return "ShieldDNS: Statistiken prüfen"
        dom = str(args.get("domain") or "").strip()
        return f"ShieldDNS: {dom}" if dom else f"ShieldDNS: {op}"

    # Playwright / Browser
    if "playwright" in name or name.startswith("browser_"):
        action = name.split("__")[-1].replace("browser_", "")
        url = str(args.get("url") or "").strip()
        domain = _extract_domain(url)
        if action == "navigate" and domain:
            return f"Browser: {domain}"
        if action == "take_screenshot":
            return "Browser: Screenshot erstellen"
        if action == "exec":
            return "Browser-Aktion ausführen"
        return f"Browser: {action}"

    # EntraMirror & AegisBot
    if "entramirror" in name:
        return f"EntraMirror: {name.split('__')[-1]}"
    if "aegis" in name:
        return f"AegisBot: {name.split('__')[-1]}"

    # Memory / Vector Search
    if name == "pgvector_search":
        return "Suche im Memory"
    if name == "pgvector_remember":
        return "Speichere im Memory"
    if name == "pgvector_forget":
        return "Bereinige Memory"
    if name in ("pgvector_profile", "pgvector_dialectic"):
        return "Prüfe Nutzerprofil"

    # Web Search & Extraction
    if name in ("search_web", "web_search"):
        query = str(args.get("query") or args.get("q") or "").strip()
        if len(query) > 34:
            query = query[:31].rstrip() + "…"
        return f'Websuche: "{query}"' if query else "Websuche"

    if name == "web_extract":
        urls = args.get("urls")
        if isinstance(urls, list) and urls:
            domains = [d for d in (_extract_domain(str(u)) for u in urls) if d]
            if len(urls) == 1 and domains:
                return f"Webseite: {domains[0]}"
            if domains:
                short = ", ".join(dict.fromkeys(domains[:2]))
                return f"Webseiten ({len(urls)}): {short}"
            return f"Webseiten lesen ({len(urls)})"
        return "Webseite lesen"

    if name in ("read_url_content", "fetch_url"):
        url = str(args.get("url") or args.get("Url") or "").strip()
        domain = _extract_domain(url)
        return f"Webseite: {domain}" if domain else "Webseite lesen"

    # Code & File Tools
    if name == "terminal":
        return _summarize_terminal_command(str(args.get("command") or ""))

    if name == "execute_code":
        return "Python-Code ausführen"

    if name in ("view_file", "read_file"):
        base = _basename(str(args.get("AbsolutePath") or args.get("path") or args.get("file_path") or ""))
        return f"Lese {base}" if base else "Datei lesen"

    if name in ("write_to_file", "replace_file_content", "patch", "write_file"):
        base = _basename(str(args.get("TargetFile") or args.get("path") or ""))
        verb = "Schreibe" if name in ("write_file", "write_to_file") else "Bearbeite"
        return f"{verb} {base}" if base else "Datei bearbeiten"

    if name == "search_files":
        pat = str(args.get("pattern") or "").strip()
        if pat and len(pat) <= 24:
            return f"Dateisuche: {pat}"
        return "Dateien durchsuchen"

    if name == "skill_view":
        sname = str(args.get("name") or "").strip()
        return f"Lade Skill: {sname}" if sname else "Lade Skill"

    if name == "skill_manage":
        return "Aktualisiere Skill"

    if name == "clarify":
        return "Warte auf Auswahl"

    if name == "_thinking":
        return "Analysiere…"

    if "mcp" in name:
        tool = str(args.get("tool") or args.get("ToolName") or name).strip()
        return f"MCP: {tool}"

    if preview:
        clean_prev = preview.strip()
        if clean_prev.startswith("http"):
            dom = _extract_domain(clean_prev)
            if dom:
                return f"{tool_name}: {dom}"
        if len(clean_prev) > 36:
            clean_prev = clean_prev[:33].rstrip() + "…"
        return f"{tool_name}: {clean_prev}"

    return f"Ausführen: {tool_name}"


def format_antigravity_bubble(
    steps: list[str],
    persona_name: str = "Hermes Agent",
    recall_count: int = 0,
    recall_note: str = "",
    finished: bool = False,
) -> str:
    """Render recall note + sliding-window tool progress inside ONE single Telegram blockquote card."""
    badge = "`Fertig`" if finished else "`Working`"
    icon = "✅" if finished else "⚡"
    header = f"> {icon} **{persona_name}** · {badge}"

    resolved_recall = (recall_note or "").strip()
    if not resolved_recall and recall_count > 0:
        resolved_recall = "1 Erinnerung geladen" if recall_count == 1 else f"{recall_count} Erinnerungen geladen"

    valid_steps: list[str] = []
    for raw in steps or []:
        if not raw:
            continue
        s = str(raw).strip()
        if not s:
            continue
        parsed_recall = parse_recall_note(s)
        if parsed_recall:
            resolved_recall = parsed_recall
            continue
        if s.startswith(("💬", "*💬")) or "Modell:" in s or "Tokens:" in s:
            continue
        cleaned = _sanitize_step(s)
        if cleaned and (not valid_steps or valid_steps[-1] != cleaned):
            valid_steps.append(cleaned)

    lines = [header]
    if resolved_recall:
        lines.append(f"> 🧠 {resolved_recall}")

    if not valid_steps:
        lines.append("> • ✓ Fertig" if finished else "> • ⏳ Analysiere Anfrage…")
        return "\n".join(lines)

    # Sliding window of last 4 steps: older get ✓, active gets ⏳ (or ✓ when finished)
    recent = valid_steps[-4:]
    for idx, clean in enumerate(recent):
        is_active = (not finished) and (idx == len(recent) - 1)
        if is_active:
            suffix = "" if clean.endswith(("…", "...")) else "…"
            lines.append(f"> • ⏳ {clean}{suffix}")
        else:
            lines.append(f"> • ✓ {clean.rstrip('…. ')}")

    return "\n".join(lines)


def get_antigravity_action_keyboard(show_audit: bool = True):
    """Build the Antigravity quick-action inline buttons for Telegram."""
    try:
        from telegram import InlineKeyboardButton, InlineKeyboardMarkup

        rows = [
            [
                InlineKeyboardButton("🔄 Wiederholen", callback_data="ag:act:retry"),
                InlineKeyboardButton("🧹 Komprimieren", callback_data="ag:act:compact"),
            ],
            [
                InlineKeyboardButton("👥 Agent wechseln", callback_data="ag:menu:open"),
                InlineKeyboardButton("📊 System-Status", callback_data="ag:act:status"),
            ],
        ]
        if show_audit:
            rows.append(
                [
                    InlineKeyboardButton("🔍 Repo-Audit Status", callback_data="ag:act:audit_status"),
                    InlineKeyboardButton("🐙 Jules Status", callback_data="ag:act:jules_status"),
                ]
            )
        return InlineKeyboardMarkup(rows)
    except Exception:
        return None


def _sync_recall_state(runner) -> tuple[int, str]:
    """Return (recall_count, recall_note) scoped to the active run_generation."""
    ctx = getattr(runner, "_ctx", None)
    cur_gen = getattr(ctx, "run_generation", None)
    if cur_gen is not None and getattr(runner, "_ag_recall_gen", None) != cur_gen:
        runner._ag_recall_count = 0
        runner._ag_recall_note = ""
        runner._ag_recall_gen = cur_gen
    return int(getattr(runner, "_ag_recall_count", 0) or 0), str(getattr(runner, "_ag_recall_note", "") or "")

if __package__:
    from .antigravity_feedback_patch import (
        _patch_gateway_status_sender,
        _patch_turn_runner,
        _watch_and_patch_deferred,
        install_feedback_patch,
    )
else:
    from antigravity_feedback_patch import (  # type: ignore[no-redef]
        _patch_gateway_status_sender,
        _patch_turn_runner,
        _watch_and_patch_deferred,
        install_feedback_patch,
    )
