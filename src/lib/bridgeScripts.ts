import type { JarvisSettings } from "../types";

/**
 * Generates jarvis_ui_bridge.py which drops right beside the user's existing
 * working jarvis.py, screen.py, phone.py, config.json, and en_GB-jarvis-high.onnx.
 *
 * Features:
 *  - Self-healing Tapo auto-discovery fallback (matches owner hash + device type,
 *    saves updated plug_ip / bulb_ip back to config.json automatically)
 *  - Patches jarvis.tapo so spoken voice commands also benefit from auto-discovery
 *  - Persistent single asyncio LOOP + single-threaded SPEAK_QUEUE (zero deadlocks)
 *  - Background "Hey Jarvis" openWakeWord + Groq/offline Whisper + Piper voice loop
 *  - Zero secrets ever logged or returned over HTTP
 */
export function generateJarvisUiBridgePy(settings: JarvisSettings): string {
  const safeWakePhrase = (settings.wakePhrase || "Hey Jarvis")
    .replace(/[\\"\r\n]/g, "")
    .trim() || "Hey Jarvis";
  return `#!/usr/bin/env python3
"""
J.A.R.V.I.S. Desktop UI Bridge
Drop beside your working jarvis.py, screen.py, phone.py, config.json, and en_GB-jarvis-high.onnx.
Never logs or returns any passwords, API keys, or tokens over HTTP.
"""

import ast
import asyncio
import base64
import hashlib
import html as html_lib
import io
import json
import operator
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import sounddevice as sd

import jarvis

try:
    import screen
except ImportError:
    screen = None

HOST = "127.0.0.1"
PORT = 8765

# ── Runtime State & Persistent Event Loop ───────────────────────────────────
LOG_RING = deque(maxlen=140)
SPEAK_QUEUE = deque()
LOCK = threading.Lock()
TAPO_SCAN_LOCK = threading.Lock()
LAST_AUTO_SCAN = 0.0
OWNER_HASH_CACHE = None

LOOP = asyncio.new_event_loop()
threading.Thread(target=LOOP.run_forever, daemon=True).start()

STATE = {
    "mode": "standby",
    "wake_enabled": True,
    "last_user": "",
    "last_reply": "Good to see you, sir.",
    "last_source": "voice",
    "event_seq": 0,
    "trigger_listen": False,
    "wake_phrase": "${safeWakePhrase}",
    "reasoning_mode": "${settings.reasoningMode || "balanced"}",
    "brain_model": "",
}


def run_coro(coro):
    """Execute async work on the single persistent loop."""
    return asyncio.run_coroutine_threadsafe(coro, LOOP).result()


def log(line: str):
    stamp = time.strftime("%H:%M:%S")
    entry = f"[{stamp}] {line}"
    with LOCK:
        LOG_RING.append(entry)
    print(entry, flush=True)


def set_mode(mode: str):
    with LOCK:
        STATE["mode"] = mode


def record_exchange(user_text: str, reply_text: str, source: str = "voice") -> int:
    with LOCK:
        STATE["last_user"] = user_text
        STATE["last_reply"] = reply_text
        STATE["last_source"] = source
        STATE["event_seq"] += 1
        return STATE["event_seq"]


def save_config_ips(cfg: dict):
    """Atomically persist updated plug_ip / bulb_ip into local config.json."""
    try:
        path = jarvis.CONFIG
        if not path.exists():
            return
        data = json.loads(path.read_text(encoding="utf-8"))
        changed = False
        for key in ("plug_ip", "bulb_ip"):
            if cfg.get(key) and data.get(key) != cfg.get(key):
                data[key] = cfg[key]
                changed = True
        if not changed:
            return
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        os.replace(tmp, path)
        log(f"Saved updated Tapo IPs to config.json ({data.get('plug_ip')}, {data.get('bulb_ip')}).")
    except Exception as exc:
        log(f"Could not save updated Tapo IPs: {exc}")


# ── Self-Healing Tapo Discovery & Control ───────────────────────────────────
def _owner_hash(cfg: dict) -> str:
    global OWNER_HASH_CACHE
    email = (cfg.get("email") or "").strip().lower()
    if not email:
        return ""
    if OWNER_HASH_CACHE is None:
        OWNER_HASH_CACHE = hashlib.md5(email.encode("utf-8")).hexdigest().lower()
    return OWNER_HASH_CACHE


def _device_meta(dev) -> dict:
    info = getattr(dev, "device_info", None) or {}
    if not isinstance(info, dict):
        info = {}
    model = str(getattr(dev, "model", "") or info.get("device_model") or "").upper()
    dtype = str(getattr(dev, "device_type", "") or info.get("device_type") or "").upper()
    owner = str(info.get("owner") or "").lower()
    is_bulb = "BULB" in dtype or model.startswith("L5") or model.startswith("L6") or "LIGHT" in dtype
    is_plug = "PLUG" in dtype or model.startswith("P1") or model.startswith("P3")
    is_color = "L530" in model or "L535" in model or "L630" in model or getattr(dev, "is_color", False)
    return {
        "model": model,
        "dtype": dtype,
        "owner": owner,
        "is_bulb": is_bulb,
        "is_plug": is_plug,
        "is_color": bool(is_color),
    }


def _pick_best_candidate(found: dict, which: str, owner_md5: str):
    """Score discovered LAN devices so we select the user's plug/bulb even on busy Wi-Fi."""
    scored = []
    for ip, dev in found.items():
        meta = _device_meta(dev)
        if which == "bulb" and not meta["is_bulb"]:
            continue
        if which == "plug" and not meta["is_plug"]:
            continue
        score = 0
        if owner_md5 and meta["owner"] and owner_md5 == meta["owner"]:
            score += 100
        if which == "bulb" and meta["is_color"]:
            score += 30
        if which == "plug" and "P110" in meta["model"]:
            score += 15
        scored.append((score, ip, dev, meta))
    if not scored:
        return None, None
    scored.sort(key=lambda item: item[0], reverse=True)
    return scored[0][1], scored[0][2]


async def connect_tapo_ip(cfg: dict, ip: str, timeout: int = 4):
    from kasa import Discover
    dev = await Discover.discover_single(
        ip,
        username=cfg.get("email", ""),
        password=cfg.get("password", ""),
        discovery_timeout=timeout,
    )
    await dev.update()
    return dev


async def rediscover_tapo(cfg: dict, targets=("plug", "bulb"), force: bool = False) -> dict:
    """Scan local Wi-Fi for Tapo devices matching the user's account and update config.json."""
    global LAST_AUTO_SCAN
    now = time.time()
    if not force and (now - LAST_AUTO_SCAN) < 12.0:
        return {"plug": cfg.get("plug_ip"), "bulb": cfg.get("bulb_ip"), "found": {}}

    if not TAPO_SCAN_LOCK.acquire(blocking=False):
        return {"plug": cfg.get("plug_ip"), "bulb": cfg.get("bulb_ip"), "found": {}}

    try:
        LAST_AUTO_SCAN = now
        from kasa import Discover
        log("Scanning local Wi-Fi for Tapo devices...")
        found = await Discover.discover(
            username=cfg.get("email", ""),
            password=cfg.get("password", ""),
            discovery_timeout=5,
        )
        owner_md5 = _owner_hash(cfg)
        updated = {}
        for which in targets:
            ip, dev = _pick_best_candidate(found, which, owner_md5)
            if not ip:
                continue
            try:
                await dev.update()
                jarvis.devices[which] = dev
                old_ip = cfg.get(f"{which}_ip")
                cfg[f"{which}_ip"] = ip
                updated[which] = ip
                if old_ip != ip:
                    log(f"Auto-discovered Tapo {which} at new IP {ip} (was {old_ip or 'unset'}).")
                else:
                    log(f"Verified Tapo {which} at {ip}.")
            except Exception as exc:
                log(f"Found Tapo {which} at {ip} but login failed: {exc}")

        if updated:
            save_config_ips(cfg)
        elif not found:
            log("No Tapo devices replied to broadcast scan (check Private Wi-Fi / Firewall).")
        return {"plug": cfg.get("plug_ip"), "bulb": cfg.get("bulb_ip"), "found": updated}
    except Exception as exc:
        log(f"Tapo auto-discovery error: {exc}")
        return {"plug": cfg.get("plug_ip"), "bulb": cfg.get("bulb_ip"), "found": {}}
    finally:
        TAPO_SCAN_LOCK.release()


async def _ensure_tapo(cfg: dict, which: str):
    dev = jarvis.devices.get(which)
    if dev is not None:
        return dev

    saved_ip = (cfg.get(f"{which}_ip") or "").strip()
    if saved_ip:
        try:
            dev = await connect_tapo_ip(cfg, saved_ip, timeout=3)
            jarvis.devices[which] = dev
            return dev
        except Exception as exc:
            log(f"Tapo {which} at {saved_ip} unreachable ({exc}) — trying auto-discovery...")

    await rediscover_tapo(cfg, targets=(which,), force=False)
    dev = jarvis.devices.get(which)
    if dev is not None:
        return dev

    saved_ip = (cfg.get(f"{which}_ip") or "").strip()
    if saved_ip:
        dev = await connect_tapo_ip(cfg, saved_ip, timeout=4)
        jarvis.devices[which] = dev
        return dev
    raise RuntimeError(f"No Tapo {which} found on local network.")


async def smart_tapo(cfg: dict, which: str, on: bool, brightness=None, colour=None) -> str:
    """Drop-in replacement for jarvis.tapo() with automatic IP recovery."""
    from kasa import Module
    for attempt in (1, 2):
        try:
            dev = await _ensure_tapo(cfg, which)
            if not on:
                await dev.turn_off()
                return f"Done. The {which} is off."
            await dev.turn_on()
            light = dev.modules.get(Module.Light) if hasattr(dev, "modules") else None
            if light is not None:
                if colour and colour in jarvis.COLOURS:
                    entry = jarvis.COLOURS[colour]
                    hue, sat = entry[0], entry[1]
                    val = int(brightness) if brightness is not None else (entry[2] if len(entry) > 2 else 100)
                    await light.set_hsv(hue, sat, max(5, min(100, val)))
                elif brightness is not None:
                    await light.set_brightness(max(5, min(100, int(brightness))))
            return f"Done. The {which} is on."
        except Exception as exc:
            jarvis.devices.pop(which, None)
            if attempt == 2:
                log(f"Tapo {which} error: {exc}")
                return f"I couldn't reach the {which}."
    return f"I couldn't reach the {which}."


# Patch jarvis.tapo so both UI actions and spoken voice commands self-heal
jarvis.tapo = smart_tapo


# ── Audio & Speech Queue ────────────────────────────────────────────────────
def queue_speak(text: str):
    with LOCK:
        SPEAK_QUEUE.append(text)


def speak_with_installed_voice(text: str):
    set_mode("speaking")
    t0 = time.time()
    try:
        run_coro(jarvis.speak(text))
        log(f"Voice ready ({time.time() - t0:.2f}s)")
    except Exception as exc:
        log(f"Voice error: {exc}")
    finally:
        set_mode("standby")


# ── Safe Status Payload (Zero Secrets) ──────────────────────────────────────
def safe_status(cfg: dict) -> dict:
    with LOCK:
        logs = list(LOG_RING)[-36:]
        snapshot = dict(STATE)
    return {
        "ok": True,
        "laptop": "${settings.laptopName}",
        "mode": snapshot["mode"],
        "wake_enabled": snapshot["wake_enabled"],
        "last_user": snapshot["last_user"],
        "last_reply": snapshot["last_reply"],
        "last_source": snapshot["last_source"],
        "event_seq": snapshot["event_seq"],
        "piper_ready": jarvis.PIPER_FILE.exists(),
        "groq_configured": bool(cfg.get("groq_key")),
        "gemini_configured": bool(cfg.get("gemini_key")),
        "spotify_configured": bool(cfg.get("spotify_id")),
        "telegram_configured": bool(cfg.get("telegram_token")),
        "plug_ip": cfg.get("plug_ip", "${settings.plugIp}"),
        "bulb_ip": cfg.get("bulb_ip", "${settings.bulbIp}"),
        "plug_connected": "plug" in jarvis.devices,
        "bulb_connected": "bulb" in jarvis.devices,
        "reasoning_mode": snapshot.get("reasoning_mode", "balanced"),
        "brain_model": snapshot.get("brain_model", ""),
        "wake_phrase": snapshot.get("wake_phrase", "Hey Jarvis"),
        "settings": {
            "voice": jarvis.VOICE,
            "whisper": jarvis.WHISPER,
            "wake_sensitivity": jarvis.WAKE_SENSITIVITY,
            "pause": jarvis.PAUSE,
            "follow_up": jarvis.FOLLOW_UP,
            "wake_phrase": snapshot.get("wake_phrase", "Hey Jarvis"),
            "wake_reply": jarvis.WAKE_REPLY,
            "default_browser": jarvis.DEFAULT_BROWSER,
            "ask_first": getattr(screen, "ASK_FIRST", False) if screen else False,
            "reasoning_mode": snapshot.get("reasoning_mode", "balanced"),
        },
        "recent_logs": logs,
    }


# ── Command Routing & Direct Actions ────────────────────────────────────────
def quick_local_reply(text: str):
    t = re.sub(r"[^a-z ]", "", text.lower()).strip()
    if re.fullmatch(r"(?:what(?:s| is) )?(?:the )?time(?: is it| now| please)?", t) or t in ("time", "time please"):
        now = time.localtime()
        h = now.tm_hour % 12 or 12
        ampm = "AM" if now.tm_hour < 12 else "PM"
        return f"It's {h}:{now.tm_min:02d} {ampm}, sir."
    if re.fullmatch(r"(?:what(?:s| is) )?(?:the |todays )?(?:date|day)(?: is it| today| please)?", t):
        return time.strftime("It's %A, %d %B, sir.")
    return None


# ── Claude-Grade Free Brain, Live Web/Weather/Wiki/Math Tools & Memory ─────
_MEMORY_FILE = jarvis.CONFIG.parent / "jarvis_memory.json"

_STRICT_DIRECT_CMD = re.compile(
    r"^(?:"
    r"(?:please\\s+)?(?:turn|switch|flick)\\s+(?:on|off)\\s+(?:the\\s+)?(?:smart\\s+)?(?:plug|bulb|light|lights|lamp)\\b|"
    r"(?:the\\s+)?(?:plug|bulb|light|lights|lamp)\\s+(?:on|off)$|"
    r"dim\\s+(?:the\\s+)?(?:bulb|light|lights|lamp)\\b|"
    r"(?:make|set)\\s+(?:the\\s+)?(?:bulb|light|lights|lamp)\\s+(?:to\\s+)?(?:red|orange|yellow|green|blue|purple|pink|white|\\d+)|"
    r"(?:set\\s+)?(?:the\\s+)?volume\\s+(?:to\\s+)?\\d+|"
    r"(?:turn\\s+(?:the\\s+)?)?volume\\s+(?:up|down)$|"
    r"(?:mute|unmute|louder|quieter)$|"
    r"(?:pause|resume|unpause|skip|next\\s+song|next\\s+track|previous\\s+song|previous\\s+track|stop\\s+music|pause\\s+music|pause\\s+spotify)$|"
    r"play\\s+.{1,48}$|"
    r"(?:lock\\s+(?:my\\s+|the\\s+)?(?:laptop|pc|computer|screen)|shut\\s*down(?:\\s+(?:my|the)\\s+(?:laptop|pc|computer))?|cancel\\s+(?:the\\s+)?shut\\s*down)$|"
    r"(?:open\\s+(?:a\\s+)?new\\s+(?:vivaldi\\s+)?tab|open\\s+(?:spotify|vivaldi|notepad|discord|word|chrome|calculator)|open\\s+[a-z0-9.-]+\\.(?:com|ie|org|net|co\\.uk|io|app|ai))$|"
    r"type\\s+.+$|press\\s+enter$"
    r")",
    re.I,
)

_NON_MUSIC_PLAY = re.compile(
    r"^play\\s+(?:devil'?s\\s+advocate|with|out|along|safe|smart|it\\s+|the\\s+role|the\\s+part|a\\s+game|for\\s+time|catch|dumb|nice|hard)\\b",
    re.I,
)

_ALLOWED_IMPLICIT_ACTIONS = {
    "control_plug",
    "control_bulb",
    "control_volume",
    "control_spotify",
    "open_website",
}

# Active 100% free late-2026 Groq models (ordered by intelligence)
_GROQ_FREE_REASONING_MODELS = [
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
    "openai/gpt-oss-20b",
]

# Active free Gemini REST fallback models
_GEMINI_FREE_FALLBACK_MODELS = [
    "gemini-flash-latest",
    "gemini-2.5-flash",
]


def is_strict_direct_command(text: str) -> bool:
    """Only route unambiguous short device/PC commands to regex jarvis.command()."""
    stripped = text.strip().rstrip(".!")
    if not stripped or "?" in stripped:
        return False
    if _NON_MUSIC_PLAY.search(stripped):
        return False
    if len(stripped.split()) > 9 and not stripped.lower().startswith("type "):
        return False
    if re.search(r"\\b(should|would|could|why|how|compare|vs|versus|pros|cons|better|worth|advice|explain|plan|write|code|debug)\\b", stripped, re.I):
        if not stripped.lower().startswith("type "):
            return False
    return bool(_STRICT_DIRECT_CMD.search(stripped))


# ── Persistent Long-Term Memory (Zero Secrets) ──────────────────────────────
def _load_memories() -> list:
    try:
        if _MEMORY_FILE.exists():
            data = json.loads(_MEMORY_FILE.read_text(encoding="utf-8"))
            if isinstance(data, list):
                return [str(x).strip() for x in data if str(x).strip()][-40:]
    except Exception:
        pass
    return []


def _save_memory(fact: str):
    clean = re.sub(r"\\s+", " ", (fact or "").strip())[:240]
    if not clean:
        return
    # Never persist accidental secret-like strings
    if re.search(r"\\b(password|api[_ -]?key|token|secret|gsk_|AIza|sk-)\\b", clean, re.I):
        return
    mems = _load_memories()
    if any(m.lower() == clean.lower() for m in mems):
        return
    mems.append(clean)
    mems = mems[-40:]
    try:
        tmp = _MEMORY_FILE.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(mems, indent=2), encoding="utf-8")
        os.replace(tmp, _MEMORY_FILE)
        log(f"Remembered: {clean}")
    except Exception as exc:
        log(f"Memory save skipped: {exc}")


# ── Safe Zero-Key Live Tools (Web Search, Weather, Wikipedia, Calculator) ──
def _http_get_text(url: str, timeout: int = 8) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36",
            "Accept-Language": "en-IE,en;q=0.9",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def _http_post_json(url: str, payload: dict, headers: dict, timeout: int = 45) -> tuple:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="ignore")
        except Exception:
            pass
        return exc.code, {"error": err_body[:500]}


def _tool_web_search(query: str, max_results: int = 5) -> tuple:
    """Free zero-key live web search via DuckDuckGo Lite."""
    q = (query or "").strip()
    if not q:
        return "", []
    try:
        data = urllib.parse.urlencode({"q": q}).encode("utf-8")
        req = urllib.request.Request(
            "https://lite.duckduckgo.com/lite/",
            data=data,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=9) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")

        links = re.findall(r'<a[^>]+class=[\'"]result-link[\'"][^>]+href=[\'"]([^\'"]+)[\'"][^>]*>(.*?)</a>', raw, re.I | re.S)
        snippets = re.findall(r'<td[^>]+class=[\'"]result-snippet[\'"][^>]*>(.*?)</td>', raw, re.I | re.S)
        sources = []
        lines = []
        for idx, (href, title_html) in enumerate(links[:max_results]):
            title = html_lib.unescape(re.sub(r"<[^>]+>", "", title_html)).strip()
            snip = ""
            if idx < len(snippets):
                snip = html_lib.unescape(re.sub(r"<[^>]+>", "", snippets[idx]))
                snip = re.sub(r"\\s+", " ", snip).strip()
            clean_url = html_lib.unescape(href)
            if "uddg=" in clean_url:
                parsed = urllib.parse.parse_qs(urllib.parse.urlparse(clean_url).query)
                if "uddg" in parsed:
                    clean_url = parsed["uddg"][0]
            if not clean_url.startswith("http"):
                continue
            sources.append({"title": title[:80] or clean_url, "url": clean_url})
            lines.append(f"{idx + 1}. {title} ({clean_url})\\n   {snip}")
        return "\\n".join(lines), sources
    except Exception as exc:
        log(f"Web search skipped ({exc})")
        return "", []


def _tool_weather(city: str = "Dublin") -> str:
    """Free zero-key live weather & forecast via Open-Meteo."""
    target = (city or "Dublin").strip()
    try:
        geo_url = f"https://geocoding-api.open-meteo.com/v1/search?name={urllib.parse.quote(target)}&count=1&language=en&format=json"
        geo = json.loads(_http_get_text(geo_url, timeout=7))
        results = geo.get("results") or []
        if not results:
            return f"No weather location found for {target}."
        r = results[0]
        lat, lon = r["latitude"], r["longitude"]
        name = f"{r.get('name', target)}, {r.get('country_code', '')}".strip(", ")
        wx_url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}"
            "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,precipitation,weather_code"
            "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2"
        )
        wx = json.loads(_http_get_text(wx_url, timeout=7))
        cur = wx.get("current") or {}
        daily = wx.get("daily") or {}
        wmo = {
            0: "clear sky", 1: "mainly clear", 2: "partly cloudy", 3: "overcast",
            45: "foggy", 48: "rime fog", 51: "light drizzle", 53: "drizzle", 55: "heavy drizzle",
            61: "light rain", 63: "rain", 65: "heavy rain", 71: "light snow", 73: "snow",
            80: "rain showers", 81: "moderate showers", 82: "heavy showers", 95: "thunderstorm",
        }.get(int(cur.get("weather_code", -1)), "mixed conditions")
        hi = (daily.get("temperature_2m_max") or ["?"])[0]
        lo = (daily.get("temperature_2m_min") or ["?"])[0]
        rain_p = (daily.get("precipitation_probability_max") or ["?"])[0]
        tmr_hi = (daily.get("temperature_2m_max") or ["?", "?"])[1] if len(daily.get("temperature_2m_max") or []) > 1 else "?"
        return (
            f"Live weather for {name}: {cur.get('temperature_2m')}°C (feels like {cur.get('apparent_temperature')}°C), "
            f"{wmo}, humidity {cur.get('relative_humidity_2m')}%, wind {cur.get('wind_speed_10m')} km/h. "
            f"Today: high {hi}°C / low {lo}°C, rain chance {rain_p}%. Tomorrow high: {tmr_hi}°C."
        )
    except Exception as exc:
        log(f"Weather lookup skipped ({exc})")
        return ""


def _tool_wiki(topic: str) -> tuple:
    q = (topic or "").strip()
    if not q:
        return "", []
    try:
        url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(q.replace(' ', '_'))}"
        data = json.loads(_http_get_text(url, timeout=6))
        extract = (data.get("extract") or "").strip()
        page_url = ((data.get("content_urls") or {}).get("desktop") or {}).get("page") or ""
        if not extract:
            return "", []
        sources = [{"title": data.get("title") or q, "url": page_url}] if page_url else []
        return f"Wikipedia ({data.get('title')}): {extract[:900]}", sources
    except Exception:
        return "", []


_SAFE_OPS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.Div: operator.truediv, ast.Pow: operator.pow, ast.Mod: operator.mod,
    ast.USub: operator.neg, ast.UAdd: operator.pos,
}


def _safe_eval_math(expr: str) -> str:
    def _eval(node):
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_OPS:
            return _SAFE_OPS[type(node.op)](_eval(node.left), _eval(node.right))
        if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_OPS:
            return _SAFE_OPS[type(node.op)](_eval(node.operand))
        raise ValueError("Unsupported math expression")
    try:
        cleaned = (expr or "").replace("^", "**").replace("×", "*").replace("÷", "/").strip()
        if len(cleaned) > 100:
            return ""
        val = _eval(ast.parse(cleaned, mode="eval").body)
        return str(round(val, 8)) if isinstance(val, float) else str(val)
    except Exception:
        return ""


def _auto_prefetch_context(text: str) -> tuple:
    """Fast auto-grounding for obvious live queries (weather, news, current facts)."""
    low = text.lower()
    blocks = []
    sources = []

    if re.search(r"\\b(weather|forecast|temperature|rain|raining|sunny|wind|cold outside)\\b", low):
        m = re.search(r"\\bin\\s+([a-zA-Z ]{2,28})(?:\\?|$|,|\\btoday\\b|\\btomorrow\\b)", text, re.I)
        city = m.group(1).strip() if m else "Dublin"
        wx = _tool_weather(city)
        if wx:
            blocks.append(wx)

    if re.search(r"\\b(latest|today|yesterday|news|score|won|match|price|cost|release|current|2025|2026|2027|who is the|right now|search|google|look up)\\b", low):
        res, srcs = _tool_web_search(text, max_results=5)
        if res:
            blocks.append(f"Live web search results:\\n{res}")
            sources.extend(srcs)

    return "\\n\\n".join(blocks), sources


def _split_dual_output(raw_text: str) -> tuple:
    """Separate full rich Claude-grade answer from crisp spoken TTS summary."""
    cleaned = re.sub(r"<think>[\\s\\S]*?</think>", "", raw_text or "", flags=re.I)
    cleaned = re.sub(r"\\[\\[ACTION:[\\s\\S]*?\\]\\]", "", cleaned)
    cleaned = re.sub(r"\\[\\[REMEMBER:[\\s\\S]*?\\]\\]", "", cleaned)
    cleaned = re.sub(r"\\[\\[(?:SEARCH|WEATHER|WIKI|CALC):[\\s\\S]*?\\]\\]", "", cleaned)

    speak_match = re.search(r"\\[\\[SPEAK:\\s*([\\s\\S]*?)\\]\\]\\s*$", cleaned, flags=re.I)
    display = re.sub(r"\\[\\[SPEAK:[\\s\\S]*?\\]\\]", "", cleaned, flags=re.I).strip()

    if speak_match and speak_match.group(1).strip():
        spoken = re.sub(r"[*_\`#]+", "", speak_match.group(1))
        spoken = re.sub(r"\\s+", " ", spoken).strip()
        return display, spoken

    no_code = re.sub(r"\`\`\`[\\s\\S]*?\`\`\`", "I've written the code out on screen. ", display)
    plain = re.sub(r"^#{1,3}\\s+", "", no_code, flags=re.M)
    plain = re.sub(r"^\\s*[-*•]\\s+", "", plain, flags=re.M)
    plain = re.sub(r"[*_\`]+", "", plain)
    plain = re.sub(r"\\s+", " ", plain).strip()
    if len(plain) <= 240:
        return display, plain
    sents = re.findall(r"[^.!?]+[.!?]+", plain) or [plain]
    digest = " ".join(s.strip() for s in sents[:2]).strip()
    if len(digest) > 250:
        digest = digest[:235].rstrip() + "... The full answer is on screen."
    return display, digest


def _extract_tags(raw_text: str):
    actions = []
    memories = []
    tool_calls = []

    for m in re.finditer(r"\\[\\[ACTION:(\\{[\\s\\S]*?\\})\\]\\]", raw_text or ""):
        try:
            obj = json.loads(m.group(1))
            act_type = str(obj.get("type", "")).strip()
            act_args = obj.get("args") if isinstance(obj.get("args"), dict) else {}
            if act_type in _ALLOWED_IMPLICIT_ACTIONS:
                actions.append({"type": act_type, "args": act_args})
        except Exception:
            continue

    for m in re.finditer(r"\\[\\[REMEMBER:\\s*([\\s\\S]*?)\\]\\]", raw_text or "", flags=re.I):
        fact = m.group(1).strip()
        if fact:
            memories.append(fact)

    for kind in ("SEARCH", "WEATHER", "WIKI", "CALC"):
        for m in re.finditer(rf"\\[\\[{kind}:\\s*([\\s\\S]*?)\\]\\]", raw_text or "", flags=re.I):
            arg = m.group(1).strip()
            if arg:
                tool_calls.append((kind, arg))

    return actions, memories, tool_calls


def _build_reasoning_prompt(reasoning_mode: str, allow_tools: bool = True, live_context: str = "") -> str:
    now_str = time.strftime("%A, %d %B %Y at %I:%M %p")
    plug_state = "connected" if "plug" in jarvis.devices else "offline"
    bulb_state = "connected" if "bulb" in jarvis.devices else "offline"
    try:
        if "plug" in jarvis.devices:
            plug_state = "ON" if bool(jarvis.devices["plug"].is_on) else "OFF"
    except Exception:
        pass
    try:
        if "bulb" in jarvis.devices:
            bulb_state = "ON" if bool(jarvis.devices["bulb"].is_on) else "OFF"
    except Exception:
        pass

    memories = _load_memories()
    mem_block = ""
    if memories:
        mem_block = "\\nLong-term memory about the user:\\n" + "\\n".join(f"- {m}" for m in memories[-20:])

    depth = {
        "fast": "Think sharply and answer fast without losing accuracy or nuance.",
        "balanced": "Think carefully like a frontier assistant — weigh trade-offs, read between the lines, catch subtle intent, and deliver concrete, high-signal answers.",
        "deep": "Reason deeply and systematically. Check assumptions, catch edge cases and second-order effects, consider counterarguments, and give a sharp, decisive answer.",
    }.get(reasoning_mode, "Think carefully like a frontier assistant.")

    tool_block = ""
    if allow_tools:
        tool_block = (
            "\\nLive tools (emit ONLY if you genuinely need fresh external info or exact math, then stop):\\n"
            "- [[SEARCH: concise web query]]  — live web search for facts, news, docs, prices, sports\\n"
            "- [[WEATHER: city name]]         — live temperature, rain chance, forecast\\n"
            "- [[WIKI: exact topic]]          — Wikipedia factual summary\\n"
            "- [[CALC: arithmetic expr]]      — exact math evaluation\\n"
        )

    live_block = f"\\nLIVE DATA RETRIEVED JUST NOW (trust this over older training knowledge):\\n{live_context}\\n" if live_context else ""

    return (
        "You are J.A.R.V.I.S. — an extraordinarily smart, sharp, honest AI partner with the reasoning depth, "
        "coding skill, nuance, clarity, and judgment of Claude at its best.\\n"
        "You are NOT a stiff, literal, or shallow voice bot. Understand slang, sarcasm, frustration, context, and real intent.\\n"
        f"Local time: {now_str}. User's Windows laptop: ${settings.laptopName} (i7-1255U, 16GB RAM, Iris Xe). "
        f"Smart home: Tapo plug is {plug_state}, Tapo bulb is {bulb_state}.\\n"
        f"{depth}"
        f"{mem_block}"
        f"{tool_block}"
        f"{live_block}\\n"
        "How to respond:\\n"
        "- Match the depth to the task: brief & crisp for quick asks; genuinely thorough, structured, and concrete "
        "(markdown headings, bullet lists, fenced code blocks, exact steps, real numbers, decisive verdicts) for coding, "
        "debugging, math, writing, planning, troubleshooting, learning, or comparing options. Zero fluff, zero sycophancy.\\n"
        "- Tone: calm, witty when natural, direct, honest. Don't spam 'sir' on technical/long replies.\\n"
        "- Never hallucinate or guess current facts. Use [[SEARCH:...]] / [[WEATHER:...]] when unsure or time-sensitive.\\n"
        "- When writing a long or structured reply (over ~2 sentences or containing code/lists), add ONE final line:\\n"
        "  [[SPEAK: 1 to 2 natural, punchy spoken sentences summarizing the key takeaway for voice playback.]]\\n"
        "- When the user shares a lasting preference/fact (projects, setup, goals — NEVER passwords/API keys), append:\\n"
        "  [[REMEMBER: concise fact]]\\n"
        "- Implicit room control: ONLY when the user clearly wants to change something RIGHT NOW ('way too bright for bed'), "
        "you may append [[ACTION:{\\"type\\":\\"control_bulb\\",\\"args\\":{\\"power\\":\\"on\\",\\"brightness\\":18,\\"color\\":\\"orange\\"}}]]. "
        "Allowed types: control_plug (state), control_bulb (power, brightness, color), control_volume (action), "
        "control_spotify (action, query), open_website (url). NEVER emit [[ACTION:...]] for questions, advice, or hypotheticals."
    )


def _call_groq_once(key: str, messages: list, reasoning_mode: str):
    effort = {"fast": "low", "balanced": "medium", "deep": "high"}.get(reasoning_mode, "medium")
    # CRITICAL: reasoning models spend output tokens on internal thinking first!
    max_toks = 2048 if reasoning_mode == "fast" else (4096 if reasoning_mode == "balanced" else 6144)
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "User-Agent": "JarvisDesktopBridge/2.0",
    }
    for model in _GROQ_FREE_REASONING_MODELS:
        payload = {
            "model": model,
            "messages": messages,
            "temperature": 0.6,
            "max_completion_tokens": max_toks,
        }
        if "gpt-oss" in model:
            payload["reasoning_effort"] = effort
        status, data = _http_post_json("https://api.groq.com/openai/v1/chat/completions", payload, headers, timeout=45)
        if status == 400:
            err_txt = str(data.get("error", ""))
            if "reasoning_effort" in err_txt:
                payload.pop("reasoning_effort", None)
            if "max_completion_tokens" in err_txt:
                payload.pop("max_completion_tokens", None)
                payload["max_tokens"] = max_toks
            status, data = _http_post_json("https://api.groq.com/openai/v1/chat/completions", payload, headers, timeout=45)
        if status == 200:
            choices = data.get("choices") or []
            if choices:
                msg = choices[0].get("message") or {}
                content = str(msg.get("content") or "").strip()
                if content:
                    return content, f"groq:{model}"
                log(f"Groq {model} returned empty content (finish_reason={choices[0].get('finish_reason')}) — trying fallback...")
        else:
            log(f"Groq {model} returned HTTP {status} — trying fallback...")
    return None, ""


def _call_gemini_once(key: str, system_prompt: str, text: str, reasoning_mode: str):
    contents = []
    for item in (jarvis.history or [])[-20:]:
        role = item.get("role")
        content = item.get("content")
        if role in ("user", "assistant") and isinstance(content, str) and content.strip():
            contents.append({"role": "user" if role == "user" else "model", "parts": [{"text": content}]})
    contents.append({"role": "user", "parts": [{"text": text}]})

    payload = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {
            "temperature": 0.6,
            "maxOutputTokens": 4096 if reasoning_mode != "fast" else 2048,
        },
    }
    for model in _GEMINI_FREE_FALLBACK_MODELS:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
        status, data = _http_post_json(url, payload, {"Content-Type": "application/json"}, timeout=38)
        if status == 200:
            cands = data.get("candidates") or []
            if cands:
                parts = ((cands[0].get("content") or {}).get("parts")) or []
                out = "".join(str(p.get("text") or "") for p in parts if not p.get("thought")).strip()
                if out:
                    return out, f"gemini:{model}"
        else:
            log(f"Gemini free fallback {model} returned HTTP {status}.")
    return None, ""


def _run_llm(cfg: dict, system_prompt: str, user_text: str, reasoning_mode: str):
    groq_key = (cfg.get("groq_key") or "").strip()
    if groq_key:
        messages = [{"role": "system", "content": system_prompt}]
        for item in (jarvis.history or [])[-20:]:
            role = item.get("role")
            content = item.get("content")
            if role in ("user", "assistant") and isinstance(content, str) and content.strip():
                messages.append({"role": role, "content": content})
        messages.append({"role": "user", "content": user_text})
        raw, model_used = _call_groq_once(groq_key, messages, reasoning_mode)
        if raw:
            return raw, model_used

    gem_key = (cfg.get("gemini_key") or "").strip()
    if gem_key:
        raw, model_used = _call_gemini_once(gem_key, system_prompt, user_text, reasoning_mode)
        if raw:
            return raw, model_used

    return None, ""


async def smart_think(cfg: dict, text: str) -> tuple:
    """Two-step Claude-grade reasoning loop with live web/weather/wiki/calc tools & memory."""
    with LOCK:
        reasoning_mode = STATE.get("reasoning_mode", "balanced")

    # Step 0: Instant auto-grounding for obvious live queries
    live_context, sources = await asyncio.to_thread(_auto_prefetch_context, text)

    # Step 1: First reasoning pass (can request extra tools)
    sys_prompt = _build_reasoning_prompt(reasoning_mode, allow_tools=True, live_context=live_context)
    raw, model_used = await asyncio.to_thread(_run_llm, cfg, sys_prompt, text, reasoning_mode)

    if not raw:
        raw = await jarvis.think(cfg, text)
        model_used = "jarvis.think"
        display, spoken = _split_dual_output(raw or "")
        with LOCK:
            STATE["brain_model"] = model_used
        return display or "I couldn't reach my brain models right now.", spoken or "I couldn't reach my brain models right now.", [], sources, model_used

    actions, mems, tool_calls = _extract_tags(raw)

    # Step 2: Execute any requested live tools and synthesize verified final answer
    if tool_calls:
        extra_blocks = [live_context] if live_context else []
        for kind, arg in tool_calls[:3]:
            log(f"Tool [{kind}]: {arg}")
            if kind == "SEARCH":
                res, srcs = await asyncio.to_thread(_tool_web_search, arg, 5)
                if res:
                    extra_blocks.append(f"Web search ({arg}):\\n{res}")
                    sources.extend(srcs)
            elif kind == "WEATHER":
                wx = await asyncio.to_thread(_tool_weather, arg)
                if wx:
                    extra_blocks.append(wx)
            elif kind == "WIKI":
                wk, srcs = await asyncio.to_thread(_tool_wiki, arg)
                if wk:
                    extra_blocks.append(wk)
                    sources.extend(srcs)
            elif kind == "CALC":
                val = _safe_eval_math(arg)
                if val:
                    extra_blocks.append(f"Exact calculation: {arg} = {val}")

        if extra_blocks:
            sys_prompt_2 = _build_reasoning_prompt(reasoning_mode, allow_tools=False, live_context="\\n\\n".join(extra_blocks))
            raw2, model_used2 = await asyncio.to_thread(_run_llm, cfg, sys_prompt_2, text, reasoning_mode)
            if raw2:
                raw = raw2
                model_used = model_used2 or model_used
                actions2, mems2, _ = _extract_tags(raw)
                actions.extend(actions2)
                mems.extend(mems2)

    for fact in mems[:3]:
        _save_memory(fact)

    with LOCK:
        STATE["brain_model"] = model_used

    # Deduplicate source URLs
    seen_urls = set()
    unique_sources = []
    for s in sources:
        u = s.get("url")
        if u and u not in seen_urls:
            seen_urls.add(u)
            unique_sources.append(s)

    display, spoken = _split_dual_output(raw)
    if not display:
        display = "Here — tell me what you're trying to figure out."
        spoken = display
    return display, spoken, actions, unique_sources[:5], model_used


async def run_jarvis_text(cfg: dict, text: str, speak_reply: bool = True, source: str = "ui") -> dict:
    started = time.time()
    set_mode("thinking")
    log(f"You: {text}")
    try:
        reply = quick_local_reply(text)
        spoken_reply = reply
        engine = "instant"
        executed_actions = []
        sources = []
        model_used = ""

        if reply is None and is_strict_direct_command(text):
            cmd_reply = await jarvis.command(cfg, text)
            if cmd_reply is not None:
                reply = cmd_reply
                spoken_reply = cmd_reply
                engine = "command"

        if reply is None:
            reply, spoken_reply, implied, sources, model_used = await smart_think(cfg, text)
            engine = "reasoning"
            for act in implied:
                try:
                    res = await asyncio.to_thread(apply_action_direct, cfg, act["type"], act["args"])
                    if res.get("ok"):
                        executed_actions.append(act)
                except Exception as exc:
                    log(f"Implicit action skipped ({act['type']}): {exc}")

        elapsed_ms = int((time.time() - started) * 1000)
        if not jarvis.history or jarvis.history[-1]["content"] != reply:
            jarvis.history.extend([
                {"role": "user", "content": text},
                {"role": "assistant", "content": reply},
            ])
            del jarvis.history[:-24]
        seq = record_exchange(text, reply, source=source)
        tag = f"{engine}:{model_used}" if model_used else engine
        preview = (spoken_reply or reply)[:160]
        log(f"Jarvis [{tag}] ({elapsed_ms}ms): {preview}")
        if speak_reply:
            queue_speak(spoken_reply or reply)
        else:
            set_mode("standby")
        return {
            "ok": True,
            "reply": reply,
            "spoken_reply": spoken_reply or reply,
            "engine": engine,
            "model": model_used,
            "actions": executed_actions,
            "sources": sources,
            "elapsedMs": elapsed_ms,
            "event_seq": seq,
        }
    except Exception as exc:
        set_mode("standby")
        log(f"Error: {exc}")
        return {"ok": False, "error": str(exc)}


def _toggle_target_state(which: str) -> bool:
    dev = jarvis.devices.get(which)
    if dev is None:
        return True
    try:
        run_coro(dev.update())
        return not bool(dev.is_on)
    except Exception:
        jarvis.devices.pop(which, None)
        return True


def apply_action_direct(cfg: dict, action_type: str, args: dict) -> dict:
    if action_type == "control_plug":
        st = args.get("state", "toggle")
        on = _toggle_target_state("plug") if st == "toggle" else (st == "on")
        reply = run_coro(smart_tapo(cfg, "plug", on))
        ok = "couldn't reach" not in reply.lower()
        log(f"Tapo plug -> {'ON' if on else 'OFF'}: {reply}")
        return {"ok": ok, "reply": reply, "error": None if ok else reply, "plug_ip": cfg.get("plug_ip")}

    if action_type == "control_bulb":
        power = args.get("power")
        brightness = args.get("brightness")
        colour = str(args["color"]).lower() if args.get("color") else None
        if colour and colour not in jarvis.COLOURS:
            colour = None
        if power == "on":
            on = True
        elif power == "off":
            on = False
        elif power == "toggle":
            on = _toggle_target_state("bulb")
        else:
            on = True
        reply = run_coro(smart_tapo(cfg, "bulb", on, brightness=brightness, colour=colour))
        ok = "couldn't reach" not in reply.lower()
        log(f"Tapo bulb -> {'ON' if on else 'OFF'}: {reply}")
        return {"ok": ok, "reply": reply, "error": None if ok else reply, "bulb_ip": cfg.get("bulb_ip")}

    if action_type == "control_volume":
        act = args.get("action")
        if act in ("mute", "unmute"):
            jarvis.press(0xAD)
        elif act == "up":
            jarvis.press(0xAF, 5)
        elif act == "down":
            jarvis.press(0xAE, 5)
        return {"ok": True, "reply": "Volume adjusted."}

    if action_type == "control_spotify":
        act = args.get("action")
        if act in ("pause", "resume"):
            jarvis.press(0xB3)
            return {"ok": True, "reply": "Playback toggled."}
        if act == "next":
            jarvis.press(0xB0)
            return {"ok": True, "reply": "Skipped."}
        if act == "play" and args.get("query"):
            q = str(args["query"]).lower()
            if args.get("platform") == "youtube":
                q += " on youtube"
            return {"ok": True, "reply": jarvis.play(q)}

    if action_type == "laptop_power":
        cmd_map = {
            "lock": "lock my laptop",
            "shutdown": "shutdown",
            "cancel_shutdown": "cancel shutdown",
        }
        act = args.get("action")
        if act in cmd_map:
            return run_coro(run_jarvis_text(cfg, cmd_map[act], speak_reply=True))

    if action_type == "open_website":
        if args.get("new_tab") and screen:
            screen.act("press", {"keys": "ctrl+t"})
            return {"ok": True, "reply": "Opened new tab."}
        if args.get("url"):
            return {"ok": True, "reply": jarvis.open_website(str(args["url"]))}

    if action_type == "type_text" and screen:
        return {"ok": True, "reply": screen.type_into(str(args.get("text", "")), None, bool(args.get("press_enter")))}

    return {"ok": False, "error": f"Unhandled direct action: {action_type}"}


def capture_screenshot_data_url() -> dict:
    try:
        import pyautogui
        buf = io.BytesIO()
        pyautogui.screenshot().save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return {"ok": True, "dataUrl": f"data:image/png;base64,{b64}"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def _jarvis_log_print(*args, **kwargs):
    msg = " ".join(str(a) for a in args).strip()
    if msg:
        log(msg)


jarvis.print = _jarvis_log_print


# ── Custom Wake Phrase Helpers ──────────────────────────────────────────────
def _parse_wake_phrases(raw: str) -> list:
    parts = [re.sub(r"\\s+", " ", p.strip().lower()) for p in (raw or "").split(",")]
    cleaned = [p for p in parts if p]
    return cleaned or ["hey jarvis"]


def _is_default_wake(raw: str) -> bool:
    phrases = _parse_wake_phrases(raw)
    return all(re.fullmatch(r"(?:(?:hey|hi|ok|okay|yo)\\s+)?jarv(?:is|es|ys|s)?", p) for p in phrases)


def _match_wake_phrase(said: str, raw_phrases: str) -> tuple:
    text = (said or "").strip()
    if not text:
        return False, ""
    for phrase in _parse_wake_phrases(raw_phrases):
        if re.fullmatch(r"(?:(?:hey|hi|ok|okay|yo)\\s+)?jarv(?:is|es|ys|s)?", phrase):
            pat = r"\\b(?:hey|hay|hi|yo|ok|okay)?\\s*jarv(?:is|es|ys|s)?\\b[,.!?\\s]*(.*)$"
        else:
            words = [re.escape(w) for w in phrase.split()]
            if len(words) == 1:
                pat = r"\\b(?:hey|hay|hi|yo|ok|okay)?\\s*" + words[0] + r"\\b[,.!?\\s]*(.*)$"
            else:
                pat = r"\\b" + r"\\s+".join(words) + r"\\b[,.!?\\s]*(.*)$"
        m = re.search(pat, text, flags=re.I)
        if m:
            return True, (m.group(1) or "").strip()
    return False, ""


def _strip_wake_prefix(said: str, raw_phrases: str) -> str:
    text = (said or "").strip()
    for phrase in _parse_wake_phrases(raw_phrases):
        if re.fullmatch(r"(?:(?:hey|hi|ok|okay|yo)\\s+)?jarv(?:is|es|ys|s)?", phrase):
            pat = r"^\\W*(?:hey|hay|hi|yo|ok|okay)?\\s*jarv(?:is|es|ys|s)?\\b\\W*"
        else:
            words = [re.escape(w) for w in phrase.split()]
            if len(words) == 1:
                pat = r"^\\W*(?:hey|hay|hi|yo|ok|okay)?\\s*" + words[0] + r"\\b\\W*"
            else:
                pat = r"^\\W*" + r"\\s+".join(words) + r"\\b\\W*"
        text = re.sub(pat, "", text, flags=re.I).strip()
    return text


def _listen_for_speech_burst(stream, noise: float, expected_phrase: str):
    """Lightweight VAD buffer for custom wake phrases (exits immediately on UI/wake changes)."""
    frame_sec = float(jarvis.FRAME) / float(jarvis.RATE)
    # Lower WAKE_SENSITIVITY => easier to trigger, matching the UI slider semantics
    mult = max(1.8, 1.8 + jarvis.WAKE_SENSITIVITY * 2.2)
    threshold = max(noise * mult, 180.0)
    ring = deque(maxlen=max(3, int(0.35 / frame_sec)))
    chunks = []
    speaking = False
    quiet_s = 0.0
    speech_s = 0.0

    while True:
        with LOCK:
            if (
                SPEAK_QUEUE
                or not STATE["wake_enabled"]
                or STATE["trigger_listen"]
                or STATE.get("wake_phrase", "Hey Jarvis") != expected_phrase
            ):
                return None
        frame = jarvis.read(stream)
        vol = jarvis.volume_of(frame)
        if not speaking:
            ring.append(frame)
            if vol >= threshold:
                speaking = True
                chunks.extend(list(ring))
                chunks.append(frame)
                speech_s = frame_sec
                quiet_s = 0.0
        else:
            chunks.append(frame)
            if vol >= threshold * 0.72:
                quiet_s = 0.0
                speech_s += frame_sec
            else:
                quiet_s += frame_sec
            if quiet_s >= 0.55 or (speech_s + quiet_s) >= 3.6:
                if speech_s < 0.22:
                    chunks = []
                    speaking = False
                    quiet_s = 0.0
                    speech_s = 0.0
                    continue
                return np.concatenate(chunks)


# ── Background Voice & Wake Loop ────────────────────────────────────────────
def voice_loop(cfg: dict):
    try:
        from faster_whisper import WhisperModel
        from openwakeword.model import Model
    except Exception as exc:
        log(f"Wake word unavailable (missing package): {exc}")
        return

    if cfg.get("groq_key"):
        log("Hearing: Groq whisper-large-v3-turbo")
    else:
        log(f"Hearing: OFFLINE CPU {jarvis.WHISPER} (groq_key missing in config.json)")

    try:
        ears = WhisperModel(jarvis.WHISPER, device="cpu", compute_type="int8")
        wake = Model(wakeword_models=["hey_jarvis"], inference_framework="onnx")
    except Exception as exc:
        log(f"Failed to load voice models: {exc}")
        return

    if jarvis.PIPER_FILE.exists():
        try:
            list(jarvis.piper_chunks(jarvis.WAKE_REPLY))
            log(f"Installed Piper voice ready: {jarvis.PIPER_FILE.name}")
        except Exception as exc:
            log(f"Piper preload warning: {exc}")
    else:
        log(f"Note: {jarvis.PIPER_FILE.name} not found — using backup voice ({jarvis.VOICE}).")

    base_hints = "Vivaldi, Spotify, Tapo"

    try:
        with sd.InputStream(samplerate=jarvis.RATE, channels=1, dtype="int16", blocksize=jarvis.FRAME) as stream:
            noise = float(np.median([jarvis.volume_of(jarvis.read(stream)) for _ in range(15)]))
            stream.stop()
            jarvis.mic, jarvis.waker = stream, wake
            with LOCK:
                init_phrase = STATE.get("wake_phrase", "Hey Jarvis")
            log(f'Wake word active — say "{init_phrase}" anytime.')
            run_coro(jarvis.speak("Good to see you, sir."))

            follow = False
            while True:
                pending_text = None
                with LOCK:
                    if SPEAK_QUEUE:
                        pending_text = SPEAK_QUEUE.popleft()
                    wake_on = STATE["wake_enabled"]
                    wake_phrase = STATE.get("wake_phrase", "Hey Jarvis")
                    manual_listen = STATE["trigger_listen"]
                    if manual_listen:
                        STATE["trigger_listen"] = False

                if pending_text:
                    speak_with_installed_voice(pending_text)
                    continue

                if not wake_on and not manual_listen and not follow:
                    time.sleep(0.08)
                    continue

                hints = f"{wake_phrase}, {base_hints}"
                inline_command = ""

                stream.start()
                if not follow and not manual_listen:
                    set_mode("standby")
                    woke = False
                    if _is_default_wake(wake_phrase):
                        wake.reset()
                        while True:
                            with LOCK:
                                if (
                                    SPEAK_QUEUE
                                    or not STATE["wake_enabled"]
                                    or STATE["trigger_listen"]
                                    or not _is_default_wake(STATE.get("wake_phrase", "Hey Jarvis"))
                                ):
                                    if STATE["trigger_listen"]:
                                        STATE["trigger_listen"] = False
                                        woke = True
                                    break
                            score = max(wake.predict(jarvis.read(stream)).values())
                            if score >= jarvis.WAKE_SENSITIVITY:
                                woke = True
                                break
                        stream.stop()
                    else:
                        burst = _listen_for_speech_burst(stream, noise, wake_phrase)
                        stream.stop()
                        if burst is not None:
                            heard_wake = jarvis.transcribe(cfg, ears, burst, hints)
                            matched, rem = _match_wake_phrase(heard_wake, wake_phrase)
                            if matched:
                                woke = True
                                inline_command = rem
                        if not woke:
                            continue

                    if not woke:
                        continue
                    if not inline_command:
                        set_mode("speaking")
                        run_coro(jarvis.speak(jarvis.WAKE_REPLY))
                        stream.start()
                elif manual_listen:
                    stream.stop()
                    set_mode("speaking")
                    run_coro(jarvis.speak(jarvis.WAKE_REPLY))
                    stream.start()

                if inline_command:
                    said = inline_command
                    hear_s = 0.0
                else:
                    set_mode("listening")
                    audio = jarvis.record(stream, noise)
                    stream.stop()

                    if audio is None:
                        follow = False
                        set_mode("standby")
                        continue

                    set_mode("thinking")
                    t_hear = time.time()
                    said = jarvis.transcribe(cfg, ears, audio, hints)
                    hear_s = time.time() - t_hear

                said = _strip_wake_prefix(said, wake_phrase)
                if said.lower().strip(" .!?") in ("", "you", "bye"):
                    follow = False
                    set_mode("standby")
                    continue

                clean_words = re.sub(r"[^a-z ]", "", said.lower()).strip()
                if re.fullmatch(jarvis.DONE_WORDS, clean_words):
                    follow = False
                    record_exchange(said, "Very good, sir.", source="voice")
                    speak_with_installed_voice("Very good, sir.")
                    continue

                t_do = time.time()
                res = run_coro(run_jarvis_text(cfg, said, speak_reply=False, source="voice"))
                do_s = time.time() - t_do
                reply = res.get("reply") or "Something went wrong, sir."
                spoken = res.get("spoken_reply") or reply
                log(f"(hearing {hear_s:.2f}s, doing {do_s:.2f}s)")
                follow = False
                jarvis.interrupted = False
                speak_with_installed_voice(spoken)
                follow = jarvis.interrupted or jarvis.FOLLOW_UP == "always" or (
                    jarvis.FOLLOW_UP == "questions" and spoken.rstrip().endswith("?")
                )
    except Exception as exc:
        log(f"Microphone / wake loop stopped: {exc}")
        set_mode("standby")


# ── HTTP Bridge Server ──────────────────────────────────────────────────────
def make_handler(cfg: dict):
    class BridgeHandler(BaseHTTPRequestHandler):
        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

        def _json(self, code: int, payload: dict):
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self._cors()
            self.end_headers()
            self.wfile.write(body)

        def _body(self) -> dict:
            n = int(self.headers.get("Content-Length", "0"))
            return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}

        def do_GET(self):
            if self.path in ("/ping", "/status"):
                self._json(200, safe_status(cfg))
                return
            self._json(404, {"error": "Not found"})

        def do_POST(self):
            data = self._body()
            if self.path == "/command":
                text = str(data.get("text", "")).strip()
                if not text:
                    self._json(400, {"ok": False, "error": "text is required"})
                    return
                res = run_coro(run_jarvis_text(cfg, text, bool(data.get("speak", True)), source="ui"))
                self._json(200 if res.get("ok") else 500, res)
                return

            if self.path == "/speak":
                text = str(data.get("text", "")).strip()
                if not text:
                    self._json(400, {"ok": False, "error": "text is required"})
                    return
                queue_speak(text)
                self._json(200, {"ok": True, "piper": jarvis.PIPER_FILE.exists()})
                return

            if self.path == "/wake":
                if "enabled" in data:
                    with LOCK:
                        STATE["wake_enabled"] = bool(data["enabled"])
                    log(f"Wake word {'enabled' if data['enabled'] else 'paused'}.")
                if data.get("listen_now"):
                    with LOCK:
                        STATE["trigger_listen"] = True
                self._json(200, safe_status(cfg))
                return

            if self.path == "/tapo/rediscover":
                res = run_coro(rediscover_tapo(cfg, targets=("plug", "bulb"), force=True))
                payload = safe_status(cfg)
                payload["discovered"] = res.get("found", {})
                self._json(200, payload)
                return

            if self.path == "/action":
                res = apply_action_direct(cfg, str(data.get("type", "")), data.get("args") or {})
                self._json(200 if res.get("ok") else 400, res)
                return

            if self.path == "/settings":
                if "voice" in data:
                    jarvis.VOICE = str(data["voice"])
                if "whisper" in data:
                    jarvis.WHISPER = str(data["whisper"])
                if "wake_sensitivity" in data:
                    jarvis.WAKE_SENSITIVITY = float(data["wake_sensitivity"])
                if "pause" in data:
                    jarvis.PAUSE = float(data["pause"])
                if "follow_up" in data:
                    jarvis.FOLLOW_UP = str(data["follow_up"])
                if "wake_phrase" in data:
                    phrase = str(data["wake_phrase"]).strip()[:80] or "Hey Jarvis"
                    with LOCK:
                        STATE["wake_phrase"] = phrase
                    mode_note = "openWakeWord" if _is_default_wake(phrase) else "Whisper phrase detection"
                    log(f'Wake word set to "{phrase}" ({mode_note}).')
                if "wake_reply" in data:
                    jarvis.WAKE_REPLY = str(data["wake_reply"])
                if "default_browser" in data:
                    jarvis.DEFAULT_BROWSER = str(data["default_browser"]).lower()
                if "ask_first" in data and screen:
                    screen.ASK_FIRST = bool(data["ask_first"])
                if "reasoning_mode" in data and str(data["reasoning_mode"]) in ("fast", "balanced", "deep"):
                    with LOCK:
                        STATE["reasoning_mode"] = str(data["reasoning_mode"])
                log("Updated live Jarvis settings from desktop UI.")
                self._json(200, safe_status(cfg))
                return

            if self.path == "/screenshot":
                self._json(200, capture_screenshot_data_url())
                return

            self._json(404, {"error": "Not found"})

        def log_message(self, fmt, *args):
            pass

    return BridgeHandler


class SingleInstanceServer(ThreadingHTTPServer):
    allow_reuse_address = False


def main():
    try:
        server = SingleInstanceServer((HOST, PORT), make_handler({}))
    except OSError:
        print(f"Jarvis Bridge is already running on http://{HOST}:{PORT} — close the other window first.")
        return

    cfg = jarvis.setup_config()
    server.RequestHandlerClass = make_handler(cfg)

    if cfg.get("spotify_id"):
        try:
            jarvis.connect_spotify(cfg["spotify_id"])
            log("Spotify connected.")
        except Exception as exc:
            log(f"Spotify not connected: {exc}")

    async def warmup():
        need_scan = []
        for which in ("plug", "bulb"):
            ip = (cfg.get(f"{which}_ip") or "").strip()
            if not ip:
                need_scan.append(which)
                continue
            try:
                dev = await connect_tapo_ip(cfg, ip, timeout=3)
                jarvis.devices[which] = dev
                log(f"Connected to Tapo {which} ({ip}).")
            except Exception:
                need_scan.append(which)
        if need_scan:
            await rediscover_tapo(cfg, targets=tuple(need_scan), force=True)

    asyncio.run_coroutine_threadsafe(warmup(), LOOP)
    threading.Thread(target=voice_loop, args=(cfg,), daemon=True).start()
    log(f"Jarvis Desktop UI Bridge running at http://{HOST}:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
`;
}

export function generateLaunchAppBat(appUrl: string): string {
  return `@echo off
title J.A.R.V.I.S. Desktop Bridge
cd /d "%~dp0"
if exist venv\\Scripts\\activate.bat (
  call venv\\Scripts\\activate.bat
)
start "Jarvis Bridge" cmd /k "python jarvis_ui_bridge.py"
timeout /t 2 /nobreak >nul
start "" "%LOCALAPPDATA%\\Vivaldi\\Application\\vivaldi.exe" --app="${appUrl}" 2>nul || start "" "${appUrl}"
exit /b
`;
}

export function downloadTextFile(filename: string, content: string, mime = "text/plain"): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
