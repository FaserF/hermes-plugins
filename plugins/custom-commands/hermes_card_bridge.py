"""Parse ``hermes-card`` blocks into native Telegram InlineKeyboardMarkup buttons."""

from __future__ import annotations

import hashlib
import json
import logging
import re
from collections import OrderedDict
from typing import Any

logger = logging.getLogger("hermes_plugins.custom_commands.hermes_card_bridge")

_FENCED_CARD_RE = re.compile(r"```(?:hermes-card|json)?\s*\n(\s*\{[\s\S]*?\})\s*\n```", re.IGNORECASE)
_INLINE_CARD_RE = re.compile(r"(?:`?\bhermes-card\b`?\s*)?(\{\s*\"type\"\s*:\s*\"(?:action_card|triage_card|inline_keyboard)\")", re.IGNORECASE)
_CARD_ACTION_MAX = 500
_ACTION_CACHE: OrderedDict[str, str] = OrderedDict()
_LAST_FINAL_MESSAGES: OrderedDict[tuple[str, str], dict[str, Any]] = OrderedDict()
_LAST_PROGRESS_BUBBLES: OrderedDict[tuple[str, str], dict[str, Any]] = OrderedDict()
_MAX_LAST_FINAL = 200
_FOOTER_TAIL_RE = re.compile(r"\n+([_*]⚡[^\n]*[_*])\s*$")


def record_progress_bubble(
    chat_id: Any,
    thread_id: Any,
    message_id: Any,
    summary_quote: str,
) -> None:
    """Track the active live progress bubble so the final reply absorbs it and cleans it up."""
    if not chat_id or not message_id or not (summary_quote or "").strip():
        return
    key = (str(chat_id), str(thread_id or ""))
    _LAST_PROGRESS_BUBBLES[key] = {
        "message_id": str(message_id),
        "quote": summary_quote.strip(),
    }
    _LAST_PROGRESS_BUBBLES.move_to_end(key)
    while len(_LAST_PROGRESS_BUBBLES) > _MAX_LAST_FINAL:
        _LAST_PROGRESS_BUBBLES.popitem(last=False)


def pop_progress_bubble(chat_id: Any, thread_id: Any) -> dict[str, Any] | None:
    """Pop the active live progress bubble state for *(chat_id, thread_id)*."""
    key = (str(chat_id), str(thread_id or ""))
    return _LAST_PROGRESS_BUBBLES.pop(key, None)


def record_last_final_message(
    chat_id: Any,
    thread_id: Any,
    message_id: Any,
    text: str,
    reply_markup: Any = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    """Remember the latest final Telegram message per (chat_id, thread_id) for in-place quote appends."""
    if not chat_id or not message_id or not isinstance(text, str) or not text.strip():
        return
    stripped = text.strip()
    if stripped.startswith(("> ⚡", "> ✅", "> 🧠", "⚡ Hermes Agent")):
        return
    key = (str(chat_id), str(thread_id or ""))
    _LAST_FINAL_MESSAGES[key] = {
        "message_id": str(message_id),
        "text": text,
        "reply_markup": reply_markup,
        "metadata": dict(metadata or {}),
    }
    _LAST_FINAL_MESSAGES.move_to_end(key)
    while len(_LAST_FINAL_MESSAGES) > _MAX_LAST_FINAL:
        _LAST_FINAL_MESSAGES.popitem(last=False)


def _insert_quote_above_footer(base_text: str, note: str) -> str:
    quote_lines = []
    for ln in str(note or "").strip().splitlines():
        s = ln.strip()
        if not s:
            quote_lines.append(">")
        elif s.startswith(">"):
            quote_lines.append(s)
        else:
            quote_lines.append(f"> {s}")
    quote_block = "\n".join(quote_lines)
    if not quote_block:
        return base_text
    if quote_block in base_text:
        return base_text
    m = _FOOTER_TAIL_RE.search(base_text)
    if m:
        head = base_text[: m.start()].rstrip()
        footer = m.group(1)
        return f"{head}\n\n{quote_block}\n\n{footer}"
    return f"{base_text.rstrip()}\n\n{quote_block}"


async def append_quote_to_last_reply(adapter: Any, chat_id: Any, thread_id: Any, note: str) -> bool:
    """Edit the last final Telegram message in-place via native Rich/MarkdownV2 editing (never plain-text clobber)."""
    key = (str(chat_id), str(thread_id or ""))
    entry = _LAST_FINAL_MESSAGES.get(key)
    if not entry:
        return False
    updated = _insert_quote_above_footer(entry["text"], note)
    if updated == entry["text"]:
        return True
    if len(updated) > 30000:
        return False

    # Prefer adapter.edit_message(..., finalize=True) so Bot API 10.1 Rich Messages (tables/headings/quotes)
    # and MarkdownV2 formatting stay 100% intact instead of falling back to raw plain text!
    native_edit = getattr(adapter, "edit_message", None)
    if callable(native_edit) and entry.get("reply_markup") is None:
        try:
            res = await native_edit(
                str(chat_id),
                str(entry["message_id"]),
                updated,
                finalize=True,
                metadata=entry.get("metadata") or None,
            )
            if getattr(res, "success", False):
                entry["text"] = updated
                return True
            logger.debug("[hermes_card] Native edit_message declined quote append on %s: %s", entry["message_id"], getattr(res, "error", ""))
            return False
        except Exception as exc:
            logger.debug("[hermes_card] Native edit_message failed for %s: %s", entry["message_id"], exc)
            return False

    bot = getattr(adapter, "_bot", None)
    if bot is None or len(updated) > 4090:
        return False
    try:
        from plugins.platforms.telegram.telegram_markdown import to_markdown_v2
        from telegram.constants import ParseMode

        formatted = to_markdown_v2(updated)
        edit_kwargs: dict[str, Any] = {
            "chat_id": int(chat_id) if str(chat_id).lstrip("-").isdigit() else chat_id,
            "message_id": int(entry["message_id"]),
            "text": formatted,
            "parse_mode": ParseMode.MARKDOWN_V2,
        }
        if entry.get("reply_markup") is not None:
            edit_kwargs["reply_markup"] = entry["reply_markup"]
        await bot.edit_message_text(**edit_kwargs)
        entry["text"] = updated
        return True
    except Exception as exc:
        # Never retry with parse_mode=None — keep the original formatted message untouched!
        logger.debug("[hermes_card] MarkdownV2 quote append skipped for msg %s (preserving formatting): %s", entry["message_id"], exc)
        return False


def _store_action(action: str) -> str:
    """Keep Telegram callback_data strictly <= 64 bytes by hashing long act: instructions."""
    raw = str(action or "noop").strip() or "noop"
    if len(raw.encode("utf-8")) <= 64:
        return raw
    key = "hc:" + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:12]
    _ACTION_CACHE[key] = raw
    _ACTION_CACHE.move_to_end(key)
    while len(_ACTION_CACHE) > _CARD_ACTION_MAX:
        _ACTION_CACHE.popitem(last=False)
    return key


def resolve_card_action(callback_data: str) -> str:
    """Resolve short ``hc:<hash>`` callback token back to the full action string."""
    if callback_data in _ACTION_CACHE:
        return _ACTION_CACHE[callback_data]
    return callback_data


def _extract_balanced_json(text: str, start_brace: int) -> tuple[str, int] | None:
    depth = 0
    in_str = False
    esc = False
    for idx in range(start_brace, len(text)):
        ch = text[idx]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start_brace : idx + 1], idx + 1
    return None


def parse_hermes_card(text: str) -> tuple[str, list[list[dict[str, str]]]]:
    """Strip any fenced or bare ``hermes-card`` JSON block and return ``(clean_text, button_rows)``."""
    raw = text or ""
    if "hermes-card" not in raw and '"action_card"' not in raw and '"triage_card"' not in raw and '"inline_keyboard"' not in raw:
        return raw, []

    card_json = ""
    span: tuple[int, int] | None = None

    m = _FENCED_CARD_RE.search(raw)
    if m and any(k in m.group(1) for k in ('"action_card"', '"triage_card"', '"inline_keyboard"')):
        card_json = m.group(1)
        span = m.span()
    else:
        mi = _INLINE_CARD_RE.search(raw)
        if mi:
            brace_pos = raw.find("{", mi.start())
            if brace_pos != -1:
                extracted = _extract_balanced_json(raw, brace_pos)
                if extracted:
                    card_json, end_pos = extracted
                    start_pos = mi.start()
                    # Also strip trailing closing backtick if wrapped inline
                    if end_pos < len(raw) and raw[end_pos : end_pos + 1] == "`":
                        end_pos += 1
                    span = (start_pos, end_pos)

    if not span:
        return raw, []

    clean_text = (raw[: span[0]] + raw[span[1] :]).strip()
    clean_text = re.sub(r"\n{3,}", "\n\n", clean_text).strip()
    clean_text = re.sub(r"(?:^|\n)`?\s*hermes-card\s*`?\s*$", "", clean_text, flags=re.IGNORECASE).strip()

    try:
        card_data = json.loads(card_json)
    except json.JSONDecodeError:
        logger.debug("[hermes_card] Invalid JSON in hermes-card block; stripped raw text.")
        return clean_text, []

    card_type = str(card_data.get("type") or "").lower()
    rows: list[list[dict[str, str]]] = []
    if card_type in ("action_card", "triage_card"):
        for g in card_data.get("groups") or []:
            if not isinstance(g, dict):
                continue
            lbl = str(g.get("label") or g.get("text") or "Gruppe").strip()[:60]
            cb = _store_action(str(g.get("action") or g.get("callback_data") or f"act:{lbl}"))
            rows.append([{"text": lbl if lbl.startswith(("📦", "🚀", "✅", "⚡", "🔍")) else f"📦 {lbl}", "callback_data": cb}])
        for it in card_data.get("items") or []:
            if not isinstance(it, dict):
                continue
            lbl = str(it.get("label") or it.get("text") or it.get("title") or "Aktion").strip()[:60]
            cb = _store_action(str(it.get("action") or it.get("callback_data") or f"act:{lbl}"))
            rows.append([{"text": lbl, "callback_data": cb}])
    elif card_type == "inline_keyboard":
        for row in card_data.get("buttons") or []:
            if not isinstance(row, list):
                continue
            btn_row: list[dict[str, str]] = []
            for b in row:
                if not isinstance(b, dict):
                    continue
                lbl = str(b.get("text") or b.get("label") or "Aktion").strip()[:60]
                if b.get("url"):
                    btn_row.append({"text": lbl, "url": str(b["url"])})
                else:
                    btn_row.append({"text": lbl, "callback_data": _store_action(str(b.get("callback_data") or b.get("action") or "noop"))})
            if btn_row:
                rows.append(btn_row)
    return clean_text, rows


def build_ptb_markup(rows: list[list[dict[str, str]]]):
    """Convert button row dicts into python-telegram-bot InlineKeyboardMarkup."""
    if not rows:
        return None
    from telegram import InlineKeyboardButton, InlineKeyboardMarkup

    kb = []
    for row in rows:
        kb_row = []
        for b in row:
            if b.get("url"):
                kb_row.append(InlineKeyboardButton(b["text"], url=b["url"]))
            else:
                kb_row.append(InlineKeyboardButton(b["text"], callback_data=b["callback_data"]))
        if kb_row:
            kb.append(kb_row)
    return InlineKeyboardMarkup(kb) if kb else None


def install_hermes_card_send_hook(adapter: Any) -> bool:
    """Wrap Telegram adapter.send so any ``hermes-card`` renders as real InlineKeyboardButtons."""
    if adapter is None or getattr(adapter, "_hermes_card_hook_installed", False):
        return False
    orig_send = getattr(adapter, "send", None)
    if not callable(orig_send):
        return False

    async def patched_send(chat_id, content, reply_to=None, metadata=None, **kwargs):
        meta = dict(metadata or {})
        is_final_text = (
            isinstance(content, str)
            and bool(content.strip())
            and not meta.get("_interim_send")
            and not meta.get("is_status")
            and not meta.get("progress")
            and not meta.get("non_conversational")
            and not content.strip().startswith(("> ⚡", "> ✅", "> 🧠", "⚡ Hermes Agent"))
        )
        progress_entry: dict[str, Any] | None = None
        tid = meta.get("thread_id") or meta.get("message_thread_id")
        if is_final_text:
            progress_entry = pop_progress_bubble(chat_id, tid)
            if progress_entry and progress_entry.get("quote"):
                merged = _insert_quote_above_footer(content, progress_entry["quote"])
                if len(merged) <= 30000:
                    content = merged

        text = str(content or "") if isinstance(content, str) else content
        bot = getattr(adapter, "_bot", None)
        sent_res = None

        if isinstance(text, str) and ("hermes-card" in text or '"action_card"' in text or '"triage_card"' in text or '"inline_keyboard"' in text):
            clean_text, rows = parse_hermes_card(text)
            if rows and bot is not None:
                try:
                    markup = build_ptb_markup(rows)
                    send_kwargs: dict[str, Any] = {
                        "chat_id": int(chat_id) if str(chat_id).lstrip("-").isdigit() else chat_id,
                        "text": clean_text or "Wähle eine Aktion:",
                        "reply_markup": markup,
                    }
                    if tid:
                        try:
                            send_kwargs["message_thread_id"] = int(tid)
                        except (TypeError, ValueError) as exc:
                            logger.debug("Invalid message_thread_id %r: %s", tid, exc)
                    if reply_to:
                        try:
                            send_kwargs["reply_to_message_id"] = int(reply_to)
                        except (TypeError, ValueError) as exc:
                            logger.debug("Invalid reply_to_message_id %r: %s", reply_to, exc)
                    try:
                        from plugins.platforms.telegram.telegram_markdown import to_markdown_v2
                        from telegram.constants import ParseMode

                        msg = await bot.send_message(
                            text=to_markdown_v2(clean_text or "Wähle eine Aktion:"),
                            parse_mode=ParseMode.MARKDOWN_V2,
                            **{k: v for k, v in send_kwargs.items() if k != "text"},
                        )
                    except Exception:
                        msg = await bot.send_message(**send_kwargs)
                    from types import SimpleNamespace

                    record_last_final_message(chat_id, tid, msg.message_id, clean_text or "Wähle eine Aktion:", markup, meta)
                    sent_res = SimpleNamespace(success=True, message_id=str(msg.message_id), error=None)
                except Exception as exc:
                    logger.warning("[hermes_card] Inline button send failed, falling back to clean text: %s", exc)
            if sent_res is None:
                content = clean_text

        if sent_res is None:
            sent_res = await orig_send(chat_id, content, reply_to=reply_to, metadata=metadata, **kwargs)
            if is_final_text and getattr(sent_res, "success", False) and getattr(sent_res, "message_id", None):
                record_last_final_message(chat_id, tid, sent_res.message_id, str(content), None, meta)

        # Safety gate: ONLY delete the live progress bubble AFTER the final reply landed successfully!
        if progress_entry and getattr(sent_res, "success", False) and getattr(sent_res, "message_id", None) and bot is not None:
            try:
                old_mid = int(progress_entry["message_id"])
                new_mid = int(sent_res.message_id)
                if old_mid != new_mid:
                    await bot.delete_message(
                        chat_id=int(chat_id) if str(chat_id).lstrip("-").isdigit() else chat_id,
                        message_id=old_mid,
                    )
            except Exception as exc:
                logger.debug("[hermes_card] Progress bubble cleanup skipped: %s", exc)
        return sent_res

    adapter.send = patched_send
    adapter._hermes_card_hook_installed = True
    logger.info("[hermes_card] Installed native InlineKeyboardMarkup send hook on Telegram adapter!")
    return True
