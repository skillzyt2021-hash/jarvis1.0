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
  return `#!/usr/bin/env python3
"""
J.A.R.V.I.S. Desktop UI Bridge
Drop beside your working jarvis.py, screen.py, phone.py, config.json, and en_GB-jarvis-high.onnx.
Never logs or returns any passwords, API keys, or tokens over HTTP.
"""

import asyncio
import base64
import hashlib
import io
import json
import os
import re
import threading
import time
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
        "settings": {
            "voice": jarvis.VOICE,
            "whisper": jarvis.WHISPER,
            "wake_sensitivity": jarvis.WAKE_SENSITIVITY,
            "pause": jarvis.PAUSE,
            "follow_up": jarvis.FOLLOW_UP,
            "wake_reply": jarvis.WAKE_REPLY,
            "default_browser": jarvis.DEFAULT_BROWSER,
            "ask_first": getattr(screen, "ASK_FIRST", False) if screen else False,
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


async def run_jarvis_text(cfg: dict, text: str, speak_reply: bool = True, source: str = "ui") -> dict:
    started = time.time()
    set_mode("thinking")
    log(f"You: {text}")
    try:
        reply = quick_local_reply(text)
        engine = "instant"
        if reply is None:
            reply = await jarvis.command(cfg, text)
        if reply is None:
            reply = await jarvis.think(cfg, text)
            engine = "smart"
        elapsed_ms = int((time.time() - started) * 1000)
        if not jarvis.history or jarvis.history[-1]["content"] != reply:
            jarvis.history.extend([
                {"role": "user", "content": text},
                {"role": "assistant", "content": reply},
            ])
            del jarvis.history[:-8]
        seq = record_exchange(text, reply, source=source)
        log(f"Jarvis [{engine}] ({elapsed_ms}ms): {reply}")
        if speak_reply:
            queue_speak(reply)
        else:
            set_mode("standby")
        return {"ok": True, "reply": reply, "engine": engine, "elapsedMs": elapsed_ms, "event_seq": seq}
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

    hints = "Jarvis, Vivaldi, Spotify, Tapo"

    try:
        with sd.InputStream(samplerate=jarvis.RATE, channels=1, dtype="int16", blocksize=jarvis.FRAME) as stream:
            noise = float(np.median([jarvis.volume_of(jarvis.read(stream)) for _ in range(15)]))
            stream.stop()
            jarvis.mic, jarvis.waker = stream, wake
            log('Wake word active — say "Hey Jarvis" anytime.')
            run_coro(jarvis.speak("Good to see you, sir."))

            follow = False
            while True:
                pending_text = None
                with LOCK:
                    if SPEAK_QUEUE:
                        pending_text = SPEAK_QUEUE.popleft()
                    wake_on = STATE["wake_enabled"]
                    manual_listen = STATE["trigger_listen"]
                    if manual_listen:
                        STATE["trigger_listen"] = False

                if pending_text:
                    speak_with_installed_voice(pending_text)
                    continue

                if not wake_on and not manual_listen and not follow:
                    time.sleep(0.08)
                    continue

                stream.start()
                if not follow and not manual_listen:
                    wake.reset()
                    set_mode("standby")
                    woke = False
                    while True:
                        with LOCK:
                            if SPEAK_QUEUE or not STATE["wake_enabled"] or STATE["trigger_listen"]:
                                if STATE["trigger_listen"]:
                                    STATE["trigger_listen"] = False
                                    woke = True
                                break
                        score = max(wake.predict(jarvis.read(stream)).values())
                        if score >= jarvis.WAKE_SENSITIVITY:
                            woke = True
                            break
                    stream.stop()
                    if not woke:
                        continue
                    set_mode("speaking")
                    run_coro(jarvis.speak(jarvis.WAKE_REPLY))
                    stream.start()
                elif manual_listen:
                    stream.stop()
                    set_mode("speaking")
                    run_coro(jarvis.speak(jarvis.WAKE_REPLY))
                    stream.start()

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
                said = re.sub(r"^\\W*(hey |hi )?jarvis\\b\\W*", "", said, flags=re.I).strip()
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
                log(f"(hearing {hear_s:.2f}s, doing {do_s:.2f}s)")
                follow = False
                jarvis.interrupted = False
                speak_with_installed_voice(reply)
                follow = jarvis.interrupted or jarvis.FOLLOW_UP == "always" or (
                    jarvis.FOLLOW_UP == "questions" and reply.rstrip().endswith("?")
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
                if "wake_reply" in data:
                    jarvis.WAKE_REPLY = str(data["wake_reply"])
                if "default_browser" in data:
                    jarvis.DEFAULT_BROWSER = str(data["default_browser"]).lower()
                if "ask_first" in data and screen:
                    screen.ASK_FIRST = bool(data["ask_first"])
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
