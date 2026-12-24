"""Monkey-patch installer for single-bubble Antigravity feedback in Hermes."""

from __future__ import annotations

import asyncio
import logging
import sys
import threading
import time
from types import SimpleNamespace

logger = logging.getLogger(__name__)

if __package__:
    from .antigravity_feedback import (
        _RECALL_LEGACY_RE,
        _RECALL_LINE_RE,
        _sync_recall_state,
        clean_tool_action,
        format_antigravity_bubble,
        is_recall_status_text,
        parse_recall_note,
    )
else:
    from antigravity_feedback import (  # type: ignore[no-redef]
        _sync_recall_state,
        clean_tool_action,
        format_antigravity_bubble,
        is_recall_status_text,
        parse_recall_note,
    )

_PATCH_WATCHER_STARTED = False


def _patch_turn_runner(rtr) -> bool:
    """Install TurnRunner live single-bubble hooks on an already-imported module."""
    if getattr(rtr.TurnRunner, "_antigravity_installed", False):
        return True

    old_terminal_blocks = getattr(rtr.TurnRunner, "_progress_terminal_blocks", None)

    def patched_terminal_blocks(self, adapter, tool_name, args, emoji):
        """Replace raw terminal code fence dump with clean action phrase."""
        if tool_name == "terminal":
            action = clean_tool_action("terminal", args)
            return action, action
        if old_terminal_blocks:
            return old_terminal_blocks(self, adapter, tool_name, args, emoji)
        return None, None

    def patched_build_message(self, tool_name, preview, args):
        """Transform any tool progress event into a clean Antigravity action."""
        action = clean_tool_action(tool_name, args, preview)
        ctx = getattr(self, "_ctx", None)
        if ctx and getattr(ctx, "progress_mode", None) == "verbose":
            ctx.progress_queue.put(action)
            return None
        return action

    def _render_for_runner(self, st, *, finished: bool = False) -> tuple[str, str]:
        ctx = getattr(self, "_ctx", None)
        chat_id = str(getattr(getattr(ctx, "source", None), "chat_id", ""))
        persona = ({}).get(chat_id, "Hermes Agent")
        rcnt, rnote = _sync_recall_state(self)
        bubble = format_antigravity_bubble(
            st.progress_lines,
            persona_name=persona,
            recall_count=rcnt,
            recall_note=rnote,
            finished=finished,
        )
        return bubble, chat_id

    def _sync_progress_summary_to_bridge(self, st) -> None:
        if st.progress_msg_id is None:
            return
        try:
            try:
                from .hermes_card_bridge import record_progress_bubble
            except ImportError:
                from hermes_card_bridge import record_progress_bubble  # type: ignore[no-redef]
            ctx = getattr(self, "_ctx", None)
            chat_id = str(getattr(getattr(ctx, "source", None), "chat_id", ""))
            meta = getattr(ctx, "_status_thread_metadata", None) or {}
            tid = meta.get("thread_id") or meta.get("message_thread_id") or getattr(getattr(ctx, "source", None), "thread_id", None)
            finished_quote, _ = _render_for_runner(self, st, finished=True)
            record_progress_bubble(chat_id, tid, st.progress_msg_id, finished_quote)
        except Exception as exc:
            logger.debug("[antigravity] Progress bubble sync note: %s", exc)

    async def _locked_edit_or_send(self, st, *, finished: bool = False, allow_create: bool = True) -> bool:
        lock = getattr(st, "_ag_bubble_lock", None)
        if lock is None:
            lock = asyncio.Lock()
            st._ag_bubble_lock = lock

        async with lock:
            formatted_bubble, _ = _render_for_runner(self, st, finished=finished)
            last_sent = getattr(st, "_last_antigravity_bubble", None)
            if last_sent == formatted_bubble:
                _sync_progress_summary_to_bridge(self, st)
                return True

            if st.progress_msg_id is not None:
                res = await self._edit_progress_message(st, st.progress_msg_id, formatted_bubble)
                if getattr(res, "success", False):
                    st._last_antigravity_bubble = formatted_bubble
                    _sync_progress_summary_to_bridge(self, st)
                    return True
                err_txt = str(getattr(res, "error", "") or "").lower()
                if "message is not modified" in err_txt:
                    st._last_antigravity_bubble = formatted_bubble
                    _sync_progress_summary_to_bridge(self, st)
                    return True
                # Never flip st.can_edit=False or spawn a second bubble on transient edit errors
                logger.debug("[antigravity] Dropping failed interim edit (msg_id=%s): %s", st.progress_msg_id, err_txt[:120])
                return False

            if not allow_create:
                return False

            res = await self._send_progress_text(st, formatted_bubble)
            if getattr(res, "success", False) and getattr(res, "message_id", None):
                st.progress_msg_id = str(res.message_id)
                st._last_antigravity_bubble = formatted_bubble
                _sync_progress_summary_to_bridge(self, st)
                return True
            return False

    async def patched_send_or_edit(self, st, msg):
        """Keep ALL live tool progress strictly inside a single edited Telegram bubble."""
        return await _locked_edit_or_send(self, st, finished=False, allow_create=True)

    async def patched_flush_progress_edit(self, st):
        """Finalize edit in Antigravity format without spawning a second bubble."""
        if st.progress_msg_id is None:
            return
        try:
            await _locked_edit_or_send(self, st, finished=False, allow_create=False)
        except Exception as exc:
            logger.debug("[antigravity] Final bubble flush skipped: %s", exc)

    async def patched_roll_overflow(self, st):
        """Disable progress bubble overflow splitting — sliding window stays strictly 1 bubble."""
        return

    def patched_reset_bubble(self, st):
        """Keep the existing live progress bubble attached across interim chunks."""
        if getattr(st, "progress_msg_id", None) is not None:
            return
        if hasattr(st, "progress_lines"):
            st.progress_lines = []

    orig_status_cb = getattr(rtr.TurnRunner, "_status_callback_sync", None)
    if callable(orig_status_cb) and not getattr(rtr.TurnRunner, "_ag_status_cb_wrapped", False):
        rtr.TurnRunner._ag_status_cb_wrapped = True

        def patched_status_callback_sync(self, event_type: str, message: str) -> None:
            note = parse_recall_note(message)
            if note:
                ctx = getattr(self, "_ctx", None)
                self._ag_recall_gen = getattr(ctx, "run_generation", None)
                self._ag_recall_note = note
                m = _RECALL_LINE_RE.search(str(message or "")) or _RECALL_LEGACY_RE.search(str(message or ""))
                try:
                    self._ag_recall_count = int(m.group(1)) if (m and m.lastindex and m.group(1)) else 0
                except Exception:
                    self._ag_recall_count = 0
                return
            return orig_status_cb(self, event_type, message)

        rtr.TurnRunner._status_callback_sync = patched_status_callback_sync

    orig_bg_review = getattr(rtr.TurnRunner, "_make_bg_review_callbacks", None)
    if callable(orig_bg_review) and not getattr(rtr.TurnRunner, "_ag_bg_review_wrapped", False):
        rtr.TurnRunner._ag_bg_review_wrapped = True

        def patched_make_bg_review_callbacks(self):
            orig_send, orig_release = orig_bg_review(self)
            ctx = getattr(self, "_ctx", None)
            plat = str(getattr(getattr(getattr(ctx, "source", None), "platform", None), "value", "") or "").lower()
            if plat != "telegram":
                return orig_send, orig_release

            def _edit_or_send(message: str) -> None:
                try:
                    try:
                        from .hermes_card_bridge import append_quote_to_last_reply
                    except ImportError:
                        from hermes_card_bridge import append_quote_to_last_reply  # type: ignore[no-redef]
                    adapter = getattr(ctx, "_status_adapter", None)
                    chat_id = getattr(ctx, "_status_chat_id", None) or getattr(getattr(ctx, "source", None), "chat_id", None)
                    meta = getattr(ctx, "_status_thread_metadata", None) or {}
                    tid = meta.get("thread_id") or meta.get("message_thread_id") or getattr(getattr(ctx, "source", None), "thread_id", None)
                    if adapter is not None and chat_id:
                        async def _do_append():
                            ok = await append_quote_to_last_reply(adapter, chat_id, tid, str(message))
                            if not ok:
                                logger.debug("[antigravity] Review quote append skipped (no target msg) — suppressing spam msg.")
                            return ok
                        self._schedule(_do_append(), "bg_review quote append error")
                        return
                except Exception as exc:
                    logger.debug("[antigravity] Review quote intercept fallback: %s", exc)
                return orig_send(message)

            return _edit_or_send, orig_release

        rtr.TurnRunner._make_bg_review_callbacks = patched_make_bg_review_callbacks

    rtr.TurnRunner._progress_terminal_blocks = patched_terminal_blocks
    rtr.TurnRunner._progress_build_message = patched_build_message
    rtr.TurnRunner._progress_send_or_edit = patched_send_or_edit
    rtr.TurnRunner._flush_progress_edit = patched_flush_progress_edit
    rtr.TurnRunner._roll_progress_overflow_if_needed = patched_roll_overflow
    rtr.TurnRunner._reset_progress_bubble = patched_reset_bubble
    rtr.TurnRunner._antigravity_installed = True
    logger.info("[antigravity] Successfully installed single-bubble TurnRunner live feedback patch!")
    return True


def _patch_gateway_status_sender(gr) -> bool:
    """Belt-and-suspenders guard: suppress standalone recall banners in gateway.run."""
    orig_send_status = getattr(gr, "_send_or_update_status_coro", None)
    if not callable(orig_send_status):
        return False
    if getattr(gr, "_ag_send_status_wrapped", False):
        return True
    gr._ag_send_status_wrapped = True

    async def patched_send_or_update_status(adapter, chat_id, status_key, content, metadata):
        if is_recall_status_text(content):
            logger.debug("[antigravity] Suppressed standalone recall status bubble: %s", str(content)[:80])
            return SimpleNamespace(success=True, message_id=None, error=None)
        return await orig_send_status(adapter, chat_id, status_key, content, metadata)

    gr._send_or_update_status_coro = patched_send_or_update_status
    logger.info("[antigravity] Wrapped gateway.run._send_or_update_status_coro to absorb recall banners.")
    return True


def _watch_and_patch_deferred() -> None:
    """Poll sys.modules without forcing heavy imports so plugin load never hits the 10s timeout."""
    deadline = time.monotonic() + 180.0
    rtr_done = False
    gr_done = False
    while time.monotonic() < deadline and not (rtr_done and gr_done):
        rtr = sys.modules.get("gateway.run_turn_runner")
        if rtr is not None and hasattr(rtr, "TurnRunner") and not rtr_done:
            try:
                rtr_done = _patch_turn_runner(rtr)
            except Exception as exc:
                logger.warning("[antigravity] Deferred TurnRunner patch failed: %s", exc)
                rtr_done = True
        gr = sys.modules.get("gateway.run")
        if gr is not None and hasattr(gr, "_send_or_update_status_coro") and not gr_done:
            try:
                gr_done = _patch_gateway_status_sender(gr)
            except Exception as exc:
                logger.debug("[antigravity] Deferred _send_or_update_status_coro wrap failed: %s", exc)
                gr_done = True
        if not (rtr_done and gr_done):
            time.sleep(0.25)


def install_feedback_patch() -> bool:
    """Patch already-loaded gateway modules immediately, or defer via non-blocking sys.modules watcher."""
    global _PATCH_WATCHER_STARTED
    try:
        rtr = sys.modules.get("gateway.run_turn_runner")
        gr = sys.modules.get("gateway.run")
        rtr_ok = _patch_turn_runner(rtr) if (rtr is not None and hasattr(rtr, "TurnRunner")) else False
        gr_ok = _patch_gateway_status_sender(gr) if (gr is not None and hasattr(gr, "_send_or_update_status_coro")) else False
        if not (rtr_ok and gr_ok) and not _PATCH_WATCHER_STARTED:
            _PATCH_WATCHER_STARTED = True
            t = threading.Thread(target=_watch_and_patch_deferred, name="antigravity-patch-watcher", daemon=True)
            t.start()
            logger.info("[antigravity] Deferred single-bubble patch watcher started (non-blocking).")
        return rtr_ok or _PATCH_WATCHER_STARTED
    except Exception as exc:
        logger.warning("[antigravity] Failed to install TurnRunner patch: %s", exc)
        return False
