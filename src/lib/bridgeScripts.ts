import type { JarvisSettings } from "../types";

/**
 * Generates jarvis_ui_bridge.py which drops right beside the user's existing
 * working jarvis.py, screen.py, phone.py, config.json, and en_GB-jarvis-high.onnx.
 *
 * Includes:
 *  - Full background "Hey Jarvis" openWakeWord + Whisper listener thread
 *  - Installed Piper voice (en_GB-jarvis-high.onnx) via jarvis.speak()
 *  - Real-time mode/transcript polling for the sleek desktop UI
 *  - Zero secrets embedded or returned over HTTP
 */
export function generateJarvisUiBridgePy(settings: JarvisSettings): string {
  return `#!/usr/bin/env python3
"""
J.A.R.V.I.S. Desktop UI Bridge (with real Wake Word + installed Piper voice)
Drop this file next to your working jarvis.py, screen.py, phone.py,
config.json, and en_GB-jarvis-high.onnx.

Never returns or exposes any passwords, tokens, or API keys over HTTP.
"""

import asyncio
import base64
import io
import json
import re
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import sounddevice as sd

import jarvis

try:
    import screen
except ImportError:
    screen = None

HOST = "127.0.0.1"
PORT = 8765
LOG_RING = deque(maxlen=120)
SPEAK_QUEUE = deque()
LOCK = threading.Lock()
LOOP = asyncio.new_event_loop()
LOOP_THREAD = threading.Thread(target=LOOP.run_forever, daemon=True)
LOOP_THREAD.start()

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
    """Reuses one persistent event loop (like jarvis.py) instead of asyncio.run() overhead."""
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


def queue_speak(text: str):
    """Queues speech for the single audio thread so mic & speakers never collide."""
    with LOCK:
        SPEAK_QUEUE.append(text)


def speak_with_installed_voice(text: str):
    """Uses your installed en_GB-jarvis-high.onnx Piper voice on the single audio thread."""
    set_mode("speaking")
    t0 = time.time()
    try:
        run_coro(jarvis.speak(text))
        log(f"Voice ready ({time.time() - t0:.2f}s)")
    except Exception as exc:
        log(f"Voice error: {exc}")
    finally:
        set_mode("standby")


def safe_status(cfg: dict) -> dict:
    with LOCK:
        logs = list(LOG_RING)[-30:]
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


def quick_local_reply(text: str):
    """Instant zero-latency answers so simple clock/date checks never hit the LLM."""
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


def apply_action_direct(cfg: dict, action_type: str, args: dict) -> dict:
    if action_type == "control_plug":
        st = args.get("state", "toggle")
        try:
            if st == "toggle":
                dev = jarvis.devices.get("plug")
                if dev is not None:
                    try:
                        run_coro(dev.update())
                        on = not bool(dev.is_on)
                    except Exception:
                        jarvis.devices.pop("plug", None)
                        on = True
                else:
                    on = True
            else:
                on = st == "on"
            reply = run_coro(jarvis.tapo(cfg, "plug", on))
            log(f"Tapo plug -> {'ON' if on else 'OFF'}: {reply}")
            ok = "couldn't reach" not in reply.lower()
            return {"ok": ok, "reply": reply, "error": None if ok else reply}
        except Exception as exc:
            jarvis.devices.pop("plug", None)
            msg = f"Tapo plug error: {exc}"
            log(msg)
            return {"ok": False, "error": msg}

    if action_type == "control_bulb":
        power = args.get("power")
        brightness = args.get("brightness")
        colour = args.get("color")
        if colour:
            colour = str(colour).lower()
            if colour not in jarvis.COLOURS:
                colour = None
        try:
            if power == "on":
                on = True
            elif power == "off":
                on = False
            elif power == "toggle":
                dev = jarvis.devices.get("bulb")
                if dev is not None:
                    try:
                        run_coro(dev.update())
                        on = not bool(dev.is_on)
                    except Exception:
                        jarvis.devices.pop("bulb", None)
                        on = True
                else:
                    on = True
            else:
                on = True
            reply = run_coro(jarvis.tapo(cfg, "bulb", on, brightness=brightness, colour=colour))
            log(f"Tapo bulb -> {'ON' if on else 'OFF'}: {reply}")
            ok = "couldn't reach" not in reply.lower()
            return {"ok": ok, "reply": reply, "error": None if ok else reply}
        except Exception as exc:
            jarvis.devices.pop("bulb", None)
            msg = f"Tapo bulb error: {exc}"
            log(msg)
            return {"ok": False, "error": msg}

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
        act = args.get("action")
        cmd_map = {
            "lock": "lock my laptop",
            "shutdown": "shutdown",
            "cancel_shutdown": "cancel shutdown",
        }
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


# Mirror jarvis.py's own console messages (offline hearing fallback, rate limits, voice errors) into Live Bridge Log
jarvis.print = _jarvis_log_print


def voice_loop(cfg: dict):
    """Real background Hey Jarvis wake word + Whisper + installed Piper voice loop."""
    try:
        from faster_whisper import WhisperModel
        from openwakeword.model import Model
    except Exception as exc:
        log(f"Wake word unavailable (missing package): {exc}")
        return

    if cfg.get("groq_key"):
        log("Hearing: Groq whisper-large-v3-turbo (fast, best for accents & dictation)")
    else:
        log(f"Hearing: OFFLINE CPU {jarvis.WHISPER} (slower — groq_key missing in config.json)")

    log(f"Loading Whisper ({jarvis.WHISPER}) and Hey Jarvis wake model...")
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
        log(f"Note: {jarvis.PIPER_FILE.name} not found next to jarvis.py — will use backup voice ({jarvis.VOICE}).")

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
        for which in ("plug", "bulb"):
            if cfg.get(f"{which}_ip"):
                try:
                    from kasa import Discover
                    dev = await Discover.discover_single(
                        cfg[f"{which}_ip"], username=cfg["email"], password=cfg["password"]
                    )
                    await dev.update()
                    jarvis.devices[which] = dev
                    log(f"Connected to Tapo {which} ({cfg[f'{which}_ip']}).")
                except Exception as exc:
                    log(f"Couldn't reach Tapo {which} yet: {exc}")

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
