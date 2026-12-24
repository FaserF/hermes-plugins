"""Compact dynamic infrastructure + live Home Assistant telemetry for Hermes system prompt."""

from __future__ import annotations

import json
import logging
import os
import socket
import time
import urllib.request
from typing import Any

logger = logging.getLogger("hermes.plugins.dynamic_telemetry")

_CACHE: dict[str, Any] = {"timestamp": 0.0, "text": ""}
_CACHE_TTL = 20.0
_HA_CACHE: dict[str, Any] = {"timestamp": 0.0, "text": ""}
_HA_CACHE_TTL = 30.0


def _check_tcp(ip: str, port: int, timeout: float = 0.18) -> bool:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.settimeout(timeout)
            return s.connect_ex((ip, port)) == 0
    except OSError:
        return False


def _get_jellyfin_activity() -> tuple[bool, int]:
    active_conns = 0
    for netp in ("/host/proc/1/net/tcp", "/host/proc/1/net/tcp6", "/proc/net/tcp", "/proc/net/tcp6"):
        if os.path.exists(netp):
            try:
                with open(netp, encoding="utf-8", errors="ignore") as f:
                    for line in f:
                        parts = line.strip().split()
                        if len(parts) >= 4 and (parts[1].endswith(":1F90") or parts[2].endswith(":1F90")) and parts[3] == "01":
                            active_conns += 1
            except OSError:
                continue
    return active_conns > 0, active_conns


def _clean_val(val: Any, default: str = "") -> str:
    st = str(val or "").strip()
    return default if st in ("unknown", "unavailable", "none", "") else st


def fetch_live_ha_context_line(timeout: float = 1.5) -> str:
    """Fetch compact (<260 chars) live Home Assistant state line via POST /api/template (30s TTL)."""
    now = time.time()
    if _HA_CACHE["text"] and (now - _HA_CACHE["timestamp"]) < _HA_CACHE_TTL:
        return _HA_CACHE["text"]

    url = (os.getenv("HASS_URL") or os.getenv("HA_URL") or "http://homeassistant.local:8123").rstrip("/")
    tok = (os.getenv("HASS_TOKEN") or os.getenv("HA_TOKEN") or "").strip()
    if not tok:
        return ""

    w_ent = os.getenv("WEATHER_ENTITY", "weather.home")
    t_ent = os.getenv("WEATHER_TEMP_ENTITY", "")
    s6_dep_ent = os.getenv("COMMUTE_DEP_ENTITY", "")
    s6_del_ent = os.getenv("COMMUTE_DELAY_ENTITY", "")
    s6_can_ent = os.getenv("COMMUTE_CANCEL_ENTITY", "")
    amz_ent = os.getenv("PARCEL_AMAZON_ENTITY", "")
    hrm_ent = os.getenv("PARCEL_HERMES_ENTITY", "")
    dhl_ent = os.getenv("PARCEL_DHL_ENTITY", "")
    waste_ent = os.getenv("WASTE_ENTITY", "")

    def _st(entity_id: str) -> str:
        return f"{{{{ states('{entity_id}') }}}}" if entity_id else ""

    tpl = (
        '{"pres":"{{ states(\'person.owner\') }}",'
        '"guest":"{{ states(\'input_boolean.gast_modus\') }}",'
        '"work":"{{ states(\'input_select.work_mode\') }}",'
        '"quiet":"{{ states(\'binary_sensor.quiet_hours_active\') }}",'
        f'"w":"{_st(w_ent)}",'
        f'"t":"{_st(t_ent)}",'
        f'"s6_dep":"{_st(s6_dep_ent)}",'
        f'"s6_del":"{_st(s6_del_ent)}",'
        f'"s6_can":"{_st(s6_can_ent)}",'
        f'"amz":"{_st(amz_ent)}",'
        f'"hrm":"{_st(hrm_ent)}",'
        f'"dhl":"{_st(dhl_ent)}",'
        f'"waste":"{_st(waste_ent)}"}}'
    )
    data: dict[str, Any] = {}
    try:
        req = urllib.request.Request(
            f"{url}/api/template",
            data=json.dumps({"template": tpl}).encode("utf-8"),
            headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status == 200:
                parsed = json.loads(resp.read().decode("utf-8", errors="ignore"))
                if isinstance(parsed, dict):
                    data = parsed
    except Exception as exc:
        logger.debug("Live HA context fetch skipped: %s", exc)
        _HA_CACHE["timestamp"] = now
        return _HA_CACHE["text"]

    parts: list[str] = []
    if pres := _clean_val(data.get("pres")):
        parts.append(f"Fabian={pres}")
    if _clean_val(data.get("guest")) == "on":
        parts.append("Gast=an")
    if wm := _clean_val(data.get("work")):
        parts.append(f"Work={wm}")
    if qh := _clean_val(data.get("quiet")):
        parts.append(f"Ruhe={qh}")
    w_st = _clean_val(data.get("w"))
    w_t = _clean_val(data.get("t"))
    if w_st:
        parts.append(f"Wetter={w_st}({w_t}C)" if w_t else f"Wetter={w_st}")
    s6_flags = [lbl for k, lbl in (("s6_can", "AUSFALL"), ("s6_del", "Versp.")) if _clean_val(data.get(k)) == "on"]
    s6_dep = _clean_val(data.get("s6_dep"))
    if s6_flags:
        parts.append(f"S6={','.join(s6_flags)}" + (f"({s6_dep})" if s6_dep else ""))
    elif s6_dep:
        parts.append(f"S6={s6_dep}")
    pickup = sum(int(v) for k in ("amz", "hrm", "dhl") if (v := _clean_val(data.get(k), "0")).isdigit())
    if pickup > 0:
        parts.append(f"Pakete={pickup}")
    if waste := _clean_val(data.get("waste")):
        parts.append(f"Müll={waste[:24]}")
    try:
        from .telegram_audit import load_notify_prefs
    except (ImportError, ValueError):
        try:
            from telegram_audit import load_notify_prefs  # type: ignore[no-redef]
        except ImportError:
            load_notify_prefs = None  # type: ignore[assignment]
    if load_notify_prefs:
        cats = load_notify_prefs().get("categories", {})
        muted = sorted(k for k, v in cats.items() if isinstance(v, dict) and v.get("tier") == "digest")
        if muted:
            parts.append(f"Digest={','.join(muted[:4])}")

    line = f"[Live HA] {' | '.join(parts)}"[:260] if parts else ""
    _HA_CACHE["timestamp"] = now
    _HA_CACHE["text"] = line
    return line


def get_dynamic_telemetry_prompt_section(session_source: Any = None) -> str:
    """Return ultra-compact live host + HA telemetry without duplicating static routing contracts."""
    now = time.time()
    if _CACHE["text"] and (now - _CACHE["timestamp"]) < _CACHE_TTL:
        return _CACHE["text"]

    load5 = 0.0
    for p in ("/host/proc/loadavg", "/proc/loadavg"):
        if os.path.exists(p):
            try:
                with open(p, encoding="utf-8") as f:
                    load5 = float(f.read().split()[1])
                break
            except (OSError, ValueError, IndexError):
                continue

    ram_free_gb = 0.0
    for p in ("/host/proc/meminfo", "/proc/meminfo"):
        if os.path.exists(p):
            try:
                with open(p, encoding="utf-8") as f:
                    for line in f:
                        if line.startswith("MemAvailable:"):
                            ram_free_gb = round(int(line.split()[1]) / 1048576, 1)
                            break
                break
            except (OSError, ValueError, IndexError):
                continue

    try:
        st = os.statvfs("/host" if os.path.exists("/host") else "/")
        disk_free_gb = round((st.f_bavail * st.f_frsize) / (1024**3), 1)
    except OSError:
        disk_free_gb = 0.0

    is_streaming, conns = _get_jellyfin_activity()
    dell_up = _check_tcp(os.getenv("WORKER_HOST", ""), int(os.getenv("WORKER_SSH_PORT", "22"))) if os.getenv("WORKER_HOST") else False
    ha_up = _check_tcp(os.getenv("HA_HOST", ""), int(os.getenv("HA_PASEO_PORT", "6767"))) if os.getenv("HA_HOST") else False
    jf_str = f"STREAMING({conns})" if is_streaming else "Idle"
    dell_str = "Online" if dell_up else "Sleeping(WoL:button.8c_04_ba_0d_87_31_wake_on_lan)"

    lines = [
        f"[Live Telemetry] OracleVM: load5={load5:.2f}, ramFree={ram_free_gb}GB, diskFree={disk_free_gb}GB | Jellyfin={jf_str} | Dell={dell_str} | HA-Paseo={'Online' if ha_up else 'Offline'} | GamingPC-WoL=button.workstation_wol"
    ]
    if ha_line := fetch_live_ha_context_line():
        lines.append(ha_line)
    else:
        for ws_path in ("/opt/data/scripts/state/world_state_snapshot.json", "/opt/docker/stacks/jarvis/data/hermes/scripts/state/world_state_snapshot.json"):
            if os.path.exists(ws_path):
                try:
                    with open(ws_path, encoding="utf-8") as f:
                        ha = (json.load(f).get("ha") or {})
                    lines.append(
                        f"[Home Twin] Presence={ha.get('presence', '?')} | Weather={ha.get('weather', '?')}({ha.get('temperature_c', '?')}C) | Power={ha.get('power_watts', 0)}W"
                    )
                    break
                except (OSError, ValueError):
                    continue

    text = "\n".join(lines)
    _CACHE["timestamp"] = now
    _CACHE["text"] = text
    return text
