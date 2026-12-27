import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Lock,
  Maximize2,
  MessageSquareText,
  Mic,
  MicOff,
  Minimize2,
  MonitorPlay,
  NotebookPen,
  Radio,
  Square,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  AppView,
  BridgeStatus,
  GroundingSource,
  HardwareState,
  HudAction,
  JarvisSettings,
  LogEntry,
  OrbMode,
  Routine,
} from "./types";
import {
  DEFAULT_HARDWARE,
  DEFAULT_ROUTINES,
  DEFAULT_SETTINGS,
  resolveColorHex,
} from "./lib/defaults";
import {
  isGhostTranscript,
  matchesWakeWord,
  normalizeTranscript,
  tryFastCommand,
} from "./lib/fastCommands";
import { playSfx } from "./lib/sfx";
import { applyCustomColorway, getContrastingTextColor } from "./lib/theme";
import { VoiceOrb } from "./components/VoiceOrb";
import { CommandDeck } from "./components/CommandDeck";
import { HomeView } from "./components/HomeView";
import { RoutinesView } from "./components/RoutinesView";
import { BridgeView } from "./components/BridgeView";
import { SettingsView } from "./components/SettingsView";
import { ScreensaverOverlay } from "./components/ScreensaverOverlay";
import { MessageContent } from "./components/MessageContent";

const STORAGE_KEYS = {
  settings: "jarvis_apple_settings_v2",
  hardware: "jarvis_apple_hardware_v2",
  routines: "jarvis_apple_routines_v2",
  logs: "jarvis_apple_logs_v2",
  memories: "jarvis_memories_v1",
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) } as T;
  } catch {
    return fallback;
  }
}

function loadArray<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface SpeechRecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string; confidence: number };
  }>;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export default function App() {
  const [view, setView] = useState<AppView>("assistant");
  const [settings, setSettings] = useState<JarvisSettings>(() => {
    const loaded = loadJson<JarvisSettings>(STORAGE_KEYS.settings, DEFAULT_SETTINGS);
    try {
      const migratedKey = "jarvis_piper_default_migrated_v1";
      if (!localStorage.getItem(migratedKey)) {
        localStorage.setItem(migratedKey, "1");
        if (loaded.voiceEngine === "neural") {
          return { ...loaded, voiceEngine: "piper", wakeWordEnabled: true };
        }
      }
    } catch {
      // ignore storage errors
    }
    return loaded;
  });
  const [hardware, setHardware] = useState<HardwareState>(() =>
    loadJson<HardwareState>(STORAGE_KEYS.hardware, DEFAULT_HARDWARE)
  );
  const [routines, setRoutines] = useState<Routine[]>(() =>
    loadArray<Routine>(STORAGE_KEYS.routines, DEFAULT_ROUTINES)
  );
  const [logs, setLogs] = useState<LogEntry[]>(() =>
    loadArray<LogEntry>(STORAGE_KEYS.logs, [
      {
        id: "boot-msg",
        role: "jarvis",
        text: "Good to see you, sir.",
        timestamp: Date.now(),
      },
    ])
  );

  const [mode, setMode] = useState<OrbMode>("standby");
  const [memories, setMemories] = useState<string[]>(() => loadArray<string>(STORAGE_KEYS.memories, []));
  const [inputText, setInputText] = useState("");
  const [interimText, setInterimText] = useState("");
  const [activeReply, setActiveReply] = useState("Good to see you, sir.");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [topReveal, setTopReveal] = useState(false);
  const [bottomReveal, setBottomReveal] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [copiedDictation, setCopiedDictation] = useState(false);
  const [noteInput, setNoteInput] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [shutdownCountdown, setShutdownCountdown] = useState<number | null>(null);
  const [runningRoutineId, setRunningRoutineId] = useState<string | null>(null);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speechSupported] = useState(() => Boolean(getSpeechCtor()));
  const [bridge, setBridge] = useState<BridgeStatus>({
    connected: false,
    message: "",
  });
  const [scanningTapo, setScanningTapo] = useState(false);
  const [screensaverActive, setScreensaverActive] = useState(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("screensaver") === "1";
  });
  const [screensaverRole, setScreensaverRole] = useState<"primary" | "secondary">(() => {
    if (typeof window === "undefined") return "primary";
    const r = new URLSearchParams(window.location.search).get("role");
    return r === "secondary" ? "secondary" : "primary";
  });
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Audio refs for reactive orb
  const audioLevelRef = useRef<number>(0);
  const freqDataRef = useRef<Uint8Array | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micRafRef = useRef<number>(0);

  const activeRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const wakeRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const bridgeEventSeqRef = useRef<number>(-1);
  const lastWakeCmdAtRef = useRef<number>(0);

  const isMountedRef = useRef(true);
  const modeRef = useRef<OrbMode>(mode);
  const settingsRef = useRef(settings);
  const hardwareRef = useRef(hardware);
  const routinesRef = useRef(routines);
  const logsRef = useRef(logs);
  const memoriesRef = useRef(memories);
  const bridgeRef = useRef(bridge);
  const handleCommandRef = useRef<(raw: string) => Promise<void>>(async () => {});
  const startListeningRef = useRef<() => void>(() => {});

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    settingsRef.current = settings;
    const colors = settings.customColors || DEFAULT_SETTINGS.customColors;
    applyCustomColorway(colors);
    document.documentElement.setAttribute("data-accent", settings.accent);
    try {
      localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  // Press "/" anywhere on the orb stage to reveal and focus the hidden command bar
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (ev.key === "/" && view === "assistant") {
        ev.preventDefault();
        setBottomReveal(true);
        window.setTimeout(() => inputRef.current?.focus(), 20);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  useEffect(() => {
    hardwareRef.current = hardware;
    try {
      localStorage.setItem(STORAGE_KEYS.hardware, JSON.stringify(hardware));
    } catch {
      // ignore
    }
  }, [hardware]);

  useEffect(() => {
    routinesRef.current = routines;
    try {
      localStorage.setItem(STORAGE_KEYS.routines, JSON.stringify(routines));
    } catch {
      // ignore
    }
  }, [routines]);

  useEffect(() => {
    logsRef.current = logs;
    try {
      localStorage.setItem(STORAGE_KEYS.logs, JSON.stringify(logs.slice(-60)));
    } catch {
      // ignore
    }
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  useEffect(() => {
    bridgeRef.current = bridge;
  }, [bridge]);

  useEffect(() => {
    memoriesRef.current = memories;
    try {
      localStorage.setItem(STORAGE_KEYS.memories, JSON.stringify(memories.slice(-40)));
    } catch {
      // ignore
    }
  }, [memories]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const loadVoices = () => setBrowserVoices(window.speechSynthesis.getVoices());
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // Spotify ticker
  useEffect(() => {
    if (!hardware.spotifyPlaying) return;
    const timer = window.setInterval(() => {
      setHardware((prev) => {
        if (!prev.spotifyPlaying) return prev;
        const track = prev.spotifyQueue[prev.spotifyIndex];
        if (!track) return prev;
        const nextSec = prev.spotifyProgressSec + 1;
        if (nextSec >= track.durationSec) {
          return {
            ...prev,
            spotifyIndex: (prev.spotifyIndex + 1) % prev.spotifyQueue.length,
            spotifyProgressSec: 0,
          };
        }
        return { ...prev, spotifyProgressSec: nextSec };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [hardware.spotifyPlaying]);

  // Shutdown countdown
  useEffect(() => {
    if (shutdownCountdown === null) return;
    if (shutdownCountdown <= 0) {
      setShutdownCountdown(null);
      setMode("standby");
      setHardware((p) => ({ ...p, locked: true }));
      return;
    }
    const t = window.setTimeout(() => {
      setShutdownCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => clearTimeout(t);
  }, [shutdownCountdown]);

  const appendLog = useCallback((entry: Omit<LogEntry, "id" | "timestamp">) => {
    setLogs((prev) => [
      ...prev.slice(-59),
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
      },
    ]);
  }, []);

  const stopMicVisualizer = useCallback(() => {
    if (micRafRef.current) cancelAnimationFrame(micRafRef.current);
    micRafRef.current = 0;
    freqDataRef.current = null;
    audioLevelRef.current = 0;
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((tr) => tr.stop());
      micStreamRef.current = null;
    }
    if (micCtxRef.current) {
      void micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
  }, []);

  const startMicVisualizer = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isMountedRef.current) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      micStreamRef.current = stream;
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtor();
      micCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const pump = () => {
        analyser.getByteFrequencyData(data);
        freqDataRef.current = data;
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        audioLevelRef.current = Math.min(1, sum / (data.length * 135));
        micRafRef.current = requestAnimationFrame(pump);
      };
      micRafRef.current = requestAnimationFrame(pump);
    } catch {
      // optional
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
      audioElRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (modeRef.current === "speaking") {
      setMode(shutdownCountdown !== null ? "alert" : "standby");
    }
  }, [shutdownCountdown]);

  const stopListening = useCallback(() => {
    if (activeRecRef.current) {
      try {
        activeRecRef.current.abort();
      } catch {
        // ignore
      }
      activeRecRef.current = null;
    }
    stopMicVisualizer();
    setInterimText("");
    if (modeRef.current === "listening") {
      setMode(shutdownCountdown !== null ? "alert" : "standby");
    }
  }, [shutdownCountdown, stopMicVisualizer]);

  const interruptAll = useCallback(() => {
    playSfx("interrupt", settingsRef.current.sfxEnabled);
    stopSpeaking();
    stopListening();
  }, [stopListening, stopSpeaking]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (modeRef.current === "speaking" || modeRef.current === "listening")) {
        interruptAll();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [interruptAll]);

  const speakWithBrowser = useCallback((text: string, onDone?: () => void) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onDone?.();
      return;
    }
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const s = settingsRef.current;

    if (s.browserVoiceName) {
      const picked = voices.find((v) => v.name === s.browserVoiceName);
      if (picked) utt.voice = picked;
    } else {
      const preferred =
        voices.find((v) => /en-GB/i.test(v.lang) && /ryan|george|daniel|thomas|oliver|male/i.test(v.name)) ||
        voices.find((v) => /en-IE/i.test(v.lang)) ||
        voices.find((v) => /en-GB/i.test(v.lang)) ||
        voices[0];
      if (preferred) utt.voice = preferred;
    }

    utt.rate = s.speechRate;
    utt.pitch = 0.96;
    utt.onstart = () => setMode("speaking");
    utt.onend = () => {
      setMode((prev) => (prev === "speaking" ? "standby" : prev));
      onDone?.();
    };
    utt.onerror = () => {
      setMode((prev) => (prev === "speaking" ? "standby" : prev));
      onDone?.();
    };
    setMode("speaking");
    window.speechSynthesis.speak(utt);
  }, []);

  const speak = useCallback(
    async (text: string, options?: { force?: boolean; allowFollowUp?: boolean }) => {
      const s = settingsRef.current;
      if (!s.autoSpeak && !options?.force) return;
      const clean = text.replace(/[*_`#]/g, "").trim();
      if (!clean) return;
      stopSpeaking();

      const afterSpeech = () => {
        if (!options?.allowFollowUp) return;
        const shouldFollow =
          s.followUpMode === "always" ||
          (s.followUpMode === "questions" && clean.endsWith("?"));
        if (shouldFollow && modeRef.current === "standby") {
          window.setTimeout(() => startListeningRef.current(), 220);
        }
      };

      if (s.voiceEngine === "piper" && bridgeRef.current.connected) {
        try {
          const base = s.bridgeUrl.replace(/\/+$/, "");
          await fetch(`${base}/speak`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: clean }),
          });
          return;
        } catch {
          // fallback below if bridge dropped
        }
      }

      if (s.voiceEngine === "neural") {
        const cacheKey = `${s.neuralVoice}:${clean}`;
        try {
          setMode("speaking");
          let dataUrl = ttsCacheRef.current.get(cacheKey);
          if (!dataUrl) {
            const resp = await fetch("/api/tts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text: clean, voice: s.neuralVoice }),
            });
            if (!resp.ok) throw new Error("TTS failed");
            const data = (await resp.json()) as { audioBase64?: string; mimeType?: string };
            if (!data.audioBase64) throw new Error("Empty audio");
            dataUrl = `data:${data.mimeType || "audio/wav"};base64,${data.audioBase64}`;
            if (clean.length <= 40) ttsCacheRef.current.set(cacheKey, dataUrl);
          }
          if (!isMountedRef.current) return;
          const audio = new Audio(dataUrl);
          audioElRef.current = audio;
          audio.onended = () => {
            audioElRef.current = null;
            setMode((prev) => (prev === "speaking" ? "standby" : prev));
            afterSpeech();
          };
          audio.onerror = () => {
            audioElRef.current = null;
            speakWithBrowser(clean, afterSpeech);
          };
          await audio.play();
          return;
        } catch {
          if (isMountedRef.current) speakWithBrowser(clean, afterSpeech);
          return;
        }
      }

      speakWithBrowser(clean, afterSpeech);
    },
    [speakWithBrowser, stopSpeaking]
  );

  const forwardToBridge = useCallback(async (action: HudAction) => {
    if (!bridgeRef.current.connected) return;
    const base = settingsRef.current.bridgeUrl.replace(/\/+$/, "");
    try {
      const resp = await fetch(`${base}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        reply?: string;
        error?: string;
      };
      if (!resp.ok || data.ok === false) {
        const msg = data.error || data.reply || "Device action failed on the bridge.";
        setActiveReply(msg);
        appendLog({ role: "system", text: msg, error: true });
      }
    } catch {
      setBridge((prev) => ({ ...prev, connected: false, message: "Connection lost to local bridge." }));
    }
  }, [appendLog]);

  const syncBridgeSettings = useCallback(async (patch: Partial<JarvisSettings>) => {
    if (!bridgeRef.current.connected) return;
    const base = settingsRef.current.bridgeUrl.replace(/\/+$/, "");
    const payload: Record<string, unknown> = {};
    if (patch.edgeVoice !== undefined) payload.voice = patch.edgeVoice;
    if (patch.whisperModel !== undefined) payload.whisper = patch.whisperModel;
    if (patch.wakeSensitivity !== undefined) payload.wake_sensitivity = patch.wakeSensitivity;
    if (patch.pauseSeconds !== undefined) payload.pause = patch.pauseSeconds;
    if (patch.followUpMode !== undefined) payload.follow_up = patch.followUpMode;
    if (patch.wakePhrase !== undefined) payload.wake_phrase = patch.wakePhrase;
    if (patch.wakeReply !== undefined) payload.wake_reply = patch.wakeReply;
    if (patch.defaultBrowser !== undefined) payload.default_browser = patch.defaultBrowser;
    if (patch.askFirst !== undefined) payload.ask_first = patch.askFirst;
    if (patch.reasoningMode !== undefined) payload.reasoning_mode = patch.reasoningMode;
    if (Object.keys(payload).length === 0) return;
    try {
      await fetch(`${base}/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch {
      // ignore sync failure
    }
  }, []);

  const handleCaptureScreenshot = useCallback(async () => {
    if (bridgeRef.current.connected) {
      const base = settingsRef.current.bridgeUrl.replace(/\/+$/, "");
      try {
        const resp = await fetch(`${base}/screenshot`, { method: "POST" });
        const data = (await resp.json()) as { ok?: boolean; dataUrl?: string };
        if (data.ok && data.dataUrl) {
          setHardware((p) => ({ ...p, lastScreenshotUrl: data.dataUrl! }));
          setActiveReply("Screenshot captured, sir.");
          appendLog({ role: "jarvis", text: "Screenshot captured, sir.", engine: "bridge" });
          setView("home");
          return;
        }
      } catch {
        // fallback below
      }
    }
    setActiveReply("Connect the local bridge to capture your laptop screen, sir.");
    appendLog({
      role: "system",
      text: "Screen capture requires the local bridge running on your laptop.",
    });
  }, [appendLog]);

  const executeAction = useCallback(
    (action: HudAction) => {
      const a = action.args || {};
      if (action.type === "laptop_power" && a.action === "screenshot") {
        void handleCaptureScreenshot();
        return;
      }
      void forwardToBridge(action);

      switch (action.type) {
        case "control_plug": {
          const st = String(a.state || "toggle");
          setHardware((prev) => {
            const nextOn = st === "on" ? true : st === "off" ? false : !prev.plugOn;
            return {
              ...prev,
              plugOn: nextOn,
              plugWatts: nextOn ? 38.4 + Math.round(Math.random() * 140) / 10 : 0,
            };
          });
          playSfx("toggle", settingsRef.current.sfxEnabled);
          break;
        }
        case "control_bulb": {
          setHardware((prev) => {
            const p = typeof a.power === "string" ? a.power : undefined;
            const nextOn = p === "on" ? true : p === "off" ? false : p === "toggle" ? !prev.bulbOn : true;
            const nextBrightness =
              typeof a.brightness === "number"
                ? Math.min(100, Math.max(5, Math.round(a.brightness)))
                : prev.bulbBrightness;
            let nextColor = prev.bulbColor;
            let nextColorName = prev.bulbColorName;
            if (typeof a.color === "string") {
              const resolved = resolveColorHex(a.color);
              if (resolved) {
                nextColor = resolved.hex;
                nextColorName = resolved.name;
              }
            }
            return {
              ...prev,
              bulbOn: nextOn,
              bulbBrightness: nextBrightness,
              bulbColor: nextColor,
              bulbColorName: nextColorName,
            };
          });
          playSfx("toggle", settingsRef.current.sfxEnabled);
          break;
        }
        case "control_volume": {
          const volAct = String(a.action || "");
          setHardware((prev) => {
            if (volAct === "mute") return { ...prev, muted: true };
            if (volAct === "unmute") return { ...prev, muted: false };
            if (volAct === "set" && typeof a.level === "number") {
              return { ...prev, muted: false, volume: Math.min(100, Math.max(0, Math.round(a.level))) };
            }
            if (volAct === "up") return { ...prev, muted: false, volume: Math.min(100, prev.volume + 12) };
            if (volAct === "down") return { ...prev, muted: false, volume: Math.max(0, prev.volume - 12) };
            return prev;
          });
          playSfx("toggle", settingsRef.current.sfxEnabled);
          break;
        }
        case "control_spotify": {
          const spAct = String(a.action || "play");
          const query = typeof a.query === "string" ? a.query.trim() : "";
          const platform = typeof a.platform === "string" ? a.platform : "spotify";
          if (spAct === "pause") setHardware((p) => ({ ...p, spotifyPlaying: false }));
          else if (spAct === "resume") setHardware((p) => ({ ...p, spotifyPlaying: true }));
          else if (spAct === "next") {
            setHardware((p) => ({
              ...p,
              spotifyIndex: (p.spotifyIndex + 1) % p.spotifyQueue.length,
              spotifyProgressSec: 0,
              spotifyPlaying: true,
            }));
          } else if (spAct === "previous") {
            setHardware((p) => ({
              ...p,
              spotifyIndex: (p.spotifyIndex - 1 + p.spotifyQueue.length) % p.spotifyQueue.length,
              spotifyProgressSec: 0,
              spotifyPlaying: true,
            }));
          } else if (spAct === "play" && query) {
            const parts = query.split(/\s+by\s+/i);
            const title = parts[0].trim();
            const artist = parts[1]?.trim() || (platform === "youtube" ? "YouTube" : "Spotify");
            const uri =
              platform === "youtube"
                ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
                : `https://open.spotify.com/search/${encodeURIComponent(query)}`;
            setHardware((p) => {
              const existingIdx = p.spotifyQueue.findIndex(
                (t) =>
                  t.title.toLowerCase().includes(title.toLowerCase()) ||
                  t.artist.toLowerCase().includes(query.toLowerCase())
              );
              if (existingIdx >= 0) {
                return { ...p, spotifyIndex: existingIdx, spotifyProgressSec: 0, spotifyPlaying: true };
              }
              return {
                ...p,
                spotifyQueue: [
                  {
                    id: `trk-${Date.now()}`,
                    title,
                    artist,
                    album: platform === "youtube" ? "YouTube" : "Requested",
                    durationSec: 210,
                    uri,
                  },
                  ...p.spotifyQueue.slice(0, 12),
                ],
                spotifyIndex: 0,
                spotifyProgressSec: 0,
                spotifyPlaying: true,
              };
            });
          }
          playSfx("confirm", settingsRef.current.sfxEnabled);
          break;
        }
        case "type_text": {
          const text = typeof a.text === "string" ? a.text : "";
          const pressEnter = Boolean(a.press_enter);
          setHardware((p) => {
            const sep = p.dictationText && !p.dictationText.endsWith("\n") && text ? "\n" : "";
            const next = pressEnter && text ? `${text} [↵]` : text || "[↵]";
            return { ...p, dictationText: `${p.dictationText}${sep}${next}` };
          });
          setDrawerOpen(true);
          playSfx("confirm", settingsRef.current.sfxEnabled);
          break;
        }
        case "laptop_power": {
          const act = String(a.action || "");
          if (act === "lock") {
            setHardware((p) => ({ ...p, locked: true }));
            playSfx("alert", settingsRef.current.sfxEnabled);
          } else if (act === "shutdown") {
            setShutdownCountdown(15);
            setMode("alert");
            playSfx("alert", settingsRef.current.sfxEnabled);
          } else if (act === "cancel_shutdown") {
            setShutdownCountdown(null);
            setMode("standby");
            playSfx("confirm", settingsRef.current.sfxEnabled);
          }
          break;
        }
        case "add_note": {
          const content = typeof a.content === "string" ? a.content.trim() : "";
          if (content) {
            setHardware((p) => ({
              ...p,
              notes: [{ id: `n-${Date.now()}`, text: content, createdAt: Date.now() }, ...p.notes],
            }));
          }
          break;
        }
        case "remember_fact": {
          const fact = typeof a.fact === "string" ? a.fact.trim() : "";
          if (fact && !/\b(password|api[_ -]?key|token|secret)\b/i.test(fact)) {
            setMemories((prev) =>
              prev.some((m) => m.toLowerCase() === fact.toLowerCase()) ? prev : [...prev.slice(-39), fact]
            );
          }
          break;
        }
        case "run_routine": {
          const rName = String(a.name || "").toLowerCase();
          const match = routinesRef.current.find((r) => r.name.toLowerCase() === rName);
          if (match) void runRoutine(match);
          break;
        }
        case "switch_view": {
          const v = String(a.view || "assistant");
          if (v === "command" || v === "assistant") setView("assistant");
          else if (v === "devices" || v === "home") setView("home");
          else if (v === "routines") setView("routines");
          else if (v === "bridge") setView("bridge");
          else if (v === "settings") setView("settings");
          break;
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [forwardToBridge, handleCaptureScreenshot]
  );

  const runRoutine = useCallback(
    async (routine: Routine) => {
      setRunningRoutineId(routine.id);
      for (const step of routine.steps) {
        const fast = tryFastCommand(
          step.command,
          settingsRef.current,
          hardwareRef.current,
          routinesRef.current
        );
        if (fast) fast.actions.forEach(executeAction);
        await new Promise((r) => setTimeout(r, 240));
      }
      setRunningRoutineId(null);
      const reply = `${routine.name} complete, sir.`;
      setActiveReply(reply);
      appendLog({ role: "jarvis", text: reply, engine: "instant" });
      playSfx("confirm", settingsRef.current.sfxEnabled);
      void speak(reply);
    },
    [appendLog, executeAction, speak]
  );

  const handleCommand = useCallback(
    async (rawInput: string) => {
      const text = rawInput.trim();
      if (!text) return;
      stopSpeaking();
      const started = performance.now();
      setInputText("");
      setInterimText("");
      appendLog({ role: "user", text });

      const cleaned = normalizeTranscript(text, settingsRef.current.wakePhrase);
      if (!cleaned) return;

      // 1. If connected to real jarvis_ui_bridge.py, run directly on the user's actual jarvis.py!
      if (bridgeRef.current.connected) {
        setMode("thinking");
        try {
          const useBridgePiper =
            settingsRef.current.autoSpeak && settingsRef.current.voiceEngine === "piper";
          const base = settingsRef.current.bridgeUrl.replace(/\/+$/, "");
          const resp = await fetch(`${base}/command`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: cleaned, speak: useBridgePiper }),
          });
          const data = (await resp.json()) as {
            ok?: boolean;
            reply?: string;
            spoken_reply?: string;
            engine?: string;
            model?: string;
            actions?: HudAction[];
            sources?: GroundingSource[];
            elapsedMs?: number;
            event_seq?: number;
            error?: string;
          };
          if (!resp.ok || !data.ok) throw new Error(data.error || "Bridge command error");
          if (typeof data.event_seq === "number" && data.event_seq > bridgeEventSeqRef.current) {
            bridgeEventSeqRef.current = data.event_seq;
          }
          const reply = data.reply || "Done, sir.";
          const spoken = data.spoken_reply || reply;
          setActiveReply(reply);
          setMode(shutdownCountdown !== null ? "alert" : "standby");
          appendLog({
            role: "jarvis",
            text: reply,
            spokenText: spoken,
            elapsedMs: data.elapsedMs ?? Math.round(performance.now() - started),
            engine: "bridge",
            actions: data.actions,
            sources: data.sources,
          });
          // Mirror real hardware actions executed by the bridge onto local UI tiles
          const mirrorLocalAction = (act: HudAction) => {
            if (
              act.type === "control_plug" ||
              act.type === "control_bulb" ||
              act.type === "control_volume" ||
              act.type === "control_spotify"
            ) {
              const savedConnected = bridgeRef.current.connected;
              bridgeRef.current = { ...bridgeRef.current, connected: false };
              executeAction(act);
              bridgeRef.current = { ...bridgeRef.current, connected: savedConnected };
            }
          };
          if (Array.isArray(data.actions) && data.actions.length > 0) {
            data.actions.forEach(mirrorLocalAction);
          } else if (data.engine !== "reasoning") {
            const fastMirror = tryFastCommand(cleaned, settingsRef.current, hardwareRef.current, routinesRef.current);
            if (fastMirror) fastMirror.actions.forEach(mirrorLocalAction);
          }
          if (!useBridgePiper) {
            void speak(spoken, { allowFollowUp: true });
          }
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Bridge error";
          setMode("standby");
          appendLog({ role: "system", text: msg, error: true });
          return;
        }
      }

      // 2. Instant zero-quota command parser
      const fast = tryFastCommand(cleaned, settingsRef.current, hardwareRef.current, routinesRef.current);
      if (fast) {
        fast.actions.forEach(executeAction);
        const elapsed = Math.round(performance.now() - started);
        setActiveReply(fast.reply);
        appendLog({
          role: "jarvis",
          text: fast.reply,
          elapsedMs: elapsed,
          engine: "instant",
          actions: fast.actions,
        });
        const playingMusic = fast.actions.some(
          (a) => a.type === "control_spotify" && a.args.action === "play"
        );
        void speak(fast.reply, { allowFollowUp: !playingMusic });
        return;
      }

      // 3. Server-side Gemini Helium + Google Search grounding
      setMode("thinking");
      try {
        const hw = hardwareRef.current;
        const s = settingsRef.current;
        const activeTrack = hw.spotifyQueue[hw.spotifyIndex];
        const resp = await fetch("/api/jarvis", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: text,
            reasoningMode: s.reasoningMode || "balanced",
            history: logsRef.current
              .filter((l) => l.role === "user" || l.role === "jarvis")
              .slice(-20)
              .map((l) => ({ role: l.role === "user" ? "user" : "assistant", text: l.text })),
            context: {
              city: s.city,
              laptopName: s.laptopName,
              defaultBrowser: s.defaultBrowser,
              timeFormat: s.timeFormat,
              plugOn: hw.plugOn,
              bulbOn: hw.bulbOn,
              bulbBrightness: hw.bulbBrightness,
              bulbColor: hw.bulbColorName,
              volume: hw.volume,
              muted: hw.muted,
              spotifyTrack: activeTrack ? `${activeTrack.title} by ${activeTrack.artist}` : "",
              spotifyPlaying: hw.spotifyPlaying,
              bridgeConnected: false,
              routines: routinesRef.current.map((r) => r.name),
              memories: memoriesRef.current.slice(-20),
            },
          }),
        });
        const data = (await resp.json()) as {
          reply?: string;
          spokenReply?: string;
          actions?: HudAction[];
          sources?: GroundingSource[];
          thinkingSummary?: string;
          elapsedMs?: number;
          error?: string;
        };
        if (!resp.ok || data.error) throw new Error(data.error || `HTTP ${resp.status}`);
        const actions = Array.isArray(data.actions) ? data.actions : [];
        actions.forEach(executeAction);
        const reply = data.reply || "Done.";
        const spoken = data.spokenReply || reply;
        setActiveReply(reply);
        setMode(shutdownCountdown !== null ? "alert" : "standby");
        appendLog({
          role: "jarvis",
          text: reply,
          spokenText: spoken,
          elapsedMs: data.elapsedMs ?? Math.round(performance.now() - started),
          engine: "gemini",
          actions,
          sources: data.sources,
          thinkingSummary: data.thinkingSummary,
        });
        const playingMusic = actions.some(
          (a) => a.type === "control_spotify" && a.args.action === "play"
        );
        void speak(spoken, { allowFollowUp: !playingMusic });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not reach Jarvis.";
        playSfx("error", settingsRef.current.sfxEnabled);
        setMode("standby");
        setActiveReply("Something went wrong, sir.");
        appendLog({ role: "system", text: msg, error: true });
      }
    },
    [appendLog, executeAction, shutdownCountdown, speak, stopSpeaking]
  );

  useEffect(() => {
    handleCommandRef.current = handleCommand;
  }, [handleCommand]);

  const startListening = useCallback(() => {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      setActiveReply("Voice input needs Chrome, Edge, or Vivaldi. Type below anytime.");
      return;
    }
    stopSpeaking();
    stopListening();

    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = "en-IE";

    let finalTranscript = "";
    rec.onresult = (ev) => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const chunk = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finalTranscript += ` ${chunk}`;
        else interim += chunk;
      }
      setInterimText((finalTranscript + " " + interim).trim());
    };
    rec.onerror = () => {
      stopMicVisualizer();
      activeRecRef.current = null;
      setMode(shutdownCountdown !== null ? "alert" : "standby");
    };
    rec.onend = () => {
      stopMicVisualizer();
      activeRecRef.current = null;
      const heard = finalTranscript.trim();
      setInterimText("");
      if (modeRef.current === "listening") {
        setMode(shutdownCountdown !== null ? "alert" : "standby");
      }
      if (heard && !isGhostTranscript(heard)) {
        void handleCommandRef.current(heard);
      }
    };

    try {
      activeRecRef.current = rec;
      setMode("listening");
      playSfx("wake", settingsRef.current.sfxEnabled);
      rec.start();
      void startMicVisualizer();
    } catch {
      stopMicVisualizer();
      setMode("standby");
    }
  }, [shutdownCountdown, startMicVisualizer, stopListening, stopMicVisualizer, stopSpeaking]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Hands-free "Hey Jarvis" wake listener (browser fallback ONLY when bridge is offline)
  useEffect(() => {
    if (!settings.wakeWordEnabled || bridge.connected) {
      if (wakeRecRef.current) {
        try {
          wakeRecRef.current.abort();
        } catch {
          // ignore
        }
        wakeRecRef.current = null;
      }
      return;
    }
    const Ctor = getSpeechCtor();
    if (!Ctor) return;
    let cancelled = false;
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-IE";

    rec.onresult = (ev) => {
      if (
        bridgeRef.current.connected ||
        activeRecRef.current ||
        modeRef.current === "listening" ||
        modeRef.current === "thinking"
      ) {
        return;
      }
      if (Date.now() - lastWakeCmdAtRef.current < 1800) return;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const hit = matchesWakeWord(res[0].transcript, settingsRef.current.wakePhrase);
        if (hit.matched) {
          stopSpeaking();
          if (hit.remainder && res.isFinal && !isGhostTranscript(hit.remainder)) {
            lastWakeCmdAtRef.current = Date.now();
            playSfx("wake", settingsRef.current.sfxEnabled);
            void handleCommandRef.current(hit.remainder);
          } else if (!hit.remainder && res.isFinal) {
            lastWakeCmdAtRef.current = Date.now();
            try {
              rec.stop();
            } catch {
              // ignore
            }
            const ack = settingsRef.current.wakeReply || "Yes, sir?";
            setActiveReply(ack);
            void speak(ack, { allowFollowUp: false }).then(() => {
              if (!cancelled && !bridgeRef.current.connected) startListeningRef.current();
            });
          }
          break;
        }
      }
    };

    rec.onend = () => {
      if (
        !cancelled &&
        !bridgeRef.current.connected &&
        !activeRecRef.current &&
        settingsRef.current.wakeWordEnabled &&
        modeRef.current !== "listening"
      ) {
        window.setTimeout(() => {
          if (
            !cancelled &&
            !bridgeRef.current.connected &&
            !activeRecRef.current &&
            settingsRef.current.wakeWordEnabled
          ) {
            try {
              rec.start();
            } catch {
              // ignore
            }
          }
        }, 450);
      }
    };
    rec.onerror = () => {};
    wakeRecRef.current = rec;
    try {
      rec.start();
    } catch {
      // ignore
    }
    return () => {
      cancelled = true;
      try {
        rec.abort();
      } catch {
        // ignore
      }
      wakeRecRef.current = null;
    };
  }, [bridge.connected, settings.wakeWordEnabled, speak, stopSpeaking]);

  // Auto-connect & live-poll jarvis_ui_bridge.py so Hey Jarvis wake word & Piper voice sync in real time
  useEffect(() => {
    let active = true;
    const poll = async () => {
      const base = settingsRef.current.bridgeUrl.replace(/\/+$/, "");
      if (!base) return;
      try {
        const resp = await fetch(`${base}/status`);
        if (!resp.ok) throw new Error("offline");
        const d = (await resp.json()) as {
          laptop?: string;
          mode?: OrbMode;
          wake_enabled?: boolean;
          wake_phrase?: string;
          last_user?: string;
          last_reply?: string;
          last_source?: "voice" | "ui";
          event_seq?: number;
          piper_ready?: boolean;
          groq_configured?: boolean;
          gemini_configured?: boolean;
          spotify_configured?: boolean;
          telegram_configured?: boolean;
          plug_connected?: boolean;
          bulb_connected?: boolean;
          plug_ip?: string;
          bulb_ip?: string;
          reasoning_mode?: "fast" | "balanced" | "deep";
          brain_model?: string;
          recent_logs?: string[];
        };
        if (!active) return;

        const nextLogs = d.recent_logs || [];
        const prev = bridgeRef.current;
        const lastLog = nextLogs[nextLogs.length - 1] || "";
        const prevLastLog = prev.recentLogs?.[prev.recentLogs.length - 1] || "";
        const changed =
          !prev.connected ||
          prev.mode !== d.mode ||
          prev.wakeEnabled !== d.wake_enabled ||
          prev.wakePhrase !== d.wake_phrase ||
          prev.lastEventSeq !== d.event_seq ||
          prev.piperReady !== d.piper_ready ||
          prev.plugConnected !== d.plug_connected ||
          prev.bulbConnected !== d.bulb_connected ||
          prev.plugIp !== d.plug_ip ||
          prev.bulbIp !== d.bulb_ip ||
          prev.reasoningMode !== d.reasoning_mode ||
          prev.brainModel !== d.brain_model ||
          prev.recentLogs?.length !== nextLogs.length ||
          prevLastLog !== lastLog;

        if (changed) {
          setBridge({
            connected: true,
            laptop: d.laptop || settingsRef.current.laptopName,
            mode: d.mode,
            wakeEnabled: d.wake_enabled,
            wakePhrase: d.wake_phrase,
            lastUser: d.last_user,
            lastReply: d.last_reply,
            lastEventSeq: d.event_seq,
            piperReady: d.piper_ready,
            groqConfigured: d.groq_configured,
            geminiConfigured: d.gemini_configured,
            spotifyConfigured: d.spotify_configured,
            telegramConfigured: d.telegram_configured,
            plugConnected: d.plug_connected,
            bulbConnected: d.bulb_connected,
            plugIp: d.plug_ip,
            bulbIp: d.bulb_ip,
            reasoningMode: d.reasoning_mode,
            brainModel: d.brain_model,
            recentLogs: nextLogs,
            message: `Linked to ${d.laptop || settingsRef.current.laptopName}${d.piper_ready ? " · Piper voice ready" : ""}`,
          });
          if (
            (d.plug_ip && d.plug_ip !== settingsRef.current.plugIp) ||
            (d.bulb_ip && d.bulb_ip !== settingsRef.current.bulbIp)
          ) {
            setSettings((s) => ({
              ...s,
              plugIp: d.plug_ip || s.plugIp,
              bulbIp: d.bulb_ip || s.bulbIp,
            }));
          }
        }

        // Mirror live Python wake-word orb state
        if (d.mode && shutdownCountdown === null && d.mode !== modeRef.current) {
          setMode(d.mode);
        }

        // Append spoken Hey Jarvis exchanges emitted by the Python wake-word loop
        if (typeof d.event_seq === "number") {
          if (bridgeEventSeqRef.current === -1) {
            bridgeEventSeqRef.current = d.event_seq;
          } else if (d.event_seq > bridgeEventSeqRef.current) {
            bridgeEventSeqRef.current = d.event_seq;
            if (d.last_source !== "ui") {
              if (d.last_user && d.last_user !== logsRef.current[logsRef.current.length - 2]?.text) {
                appendLog({ role: "user", text: d.last_user });
              }
              if (d.last_reply) {
                setActiveReply(d.last_reply);
                if (d.last_reply !== logsRef.current[logsRef.current.length - 1]?.text) {
                  appendLog({ role: "jarvis", text: d.last_reply, engine: "bridge" });
                }
              }
            }
          }
        }
      } catch {
        if (!active) return;
        if (bridgeRef.current.connected) {
          setBridge((p) => ({
            ...p,
            connected: false,
            message: "Bridge offline. Run launch_app.bat to connect jarvis.py.",
          }));
        }
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), 1200);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [appendLog, shutdownCountdown]);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      stopMicVisualizer();
      stopSpeaking();
      stopListening();
    };
  }, [stopListening, stopMicVisualizer, stopSpeaking]);

  const testBridge = async () => {
    const base = settings.bridgeUrl.replace(/\/+$/, "");
    setBridge((p) => ({ ...p, message: `Connecting to ${base}...` }));
    try {
      const resp = await fetch(`${base}/status`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const d = (await resp.json()) as {
        laptop?: string;
        piper_ready?: boolean;
        groq_configured?: boolean;
        gemini_configured?: boolean;
        spotify_configured?: boolean;
        telegram_configured?: boolean;
        plug_connected?: boolean;
        bulb_connected?: boolean;
        recent_logs?: string[];
      };
      setBridge({
        connected: true,
        laptop: d.laptop || settings.laptopName,
        piperReady: d.piper_ready,
        groqConfigured: d.groq_configured,
        geminiConfigured: d.gemini_configured,
        spotifyConfigured: d.spotify_configured,
        telegramConfigured: d.telegram_configured,
        plugConnected: d.plug_connected,
        bulbConnected: d.bulb_connected,
        recentLogs: d.recent_logs || [],
        message: `Linked to ${d.laptop || settings.laptopName}. Commands now run through jarvis.py.`,
      });
      playSfx("confirm", settings.sfxEnabled);
    } catch {
      setBridge({
        connected: false,
        message: `Could not reach ${base}. Put jarvis_ui_bridge.py and launch_app.bat in Downloads\\Jarvis and start it.`,
      });
      playSfx("error", settings.sfxEnabled);
    }
  };

  const handleRediscoverTapo = async () => {
    if (!bridgeRef.current.connected || scanningTapo) return;
    setScanningTapo(true);
    setActiveReply("Scanning local Wi-Fi for Tapo devices…");
    try {
      const base = settingsRef.current.bridgeUrl.replace(/\/+$/, "");
      const resp = await fetch(`${base}/tapo/rediscover`, { method: "POST" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const d = (await resp.json()) as {
        plug_ip?: string;
        bulb_ip?: string;
        plug_connected?: boolean;
        bulb_connected?: boolean;
        discovered?: Record<string, string>;
        recent_logs?: string[];
      };
      setSettings((p) => ({
        ...p,
        plugIp: d.plug_ip || p.plugIp,
        bulbIp: d.bulb_ip || p.bulbIp,
      }));
      setBridge((p) => ({
        ...p,
        plugIp: d.plug_ip || p.plugIp,
        bulbIp: d.bulb_ip || p.bulbIp,
        plugConnected: d.plug_connected ?? p.plugConnected,
        bulbConnected: d.bulb_connected ?? p.bulbConnected,
        recentLogs: d.recent_logs || p.recentLogs,
      }));
      const count = Object.keys(d.discovered || {}).length;
      const msg =
        count > 0
          ? `Found ${count} Tapo device${count === 1 ? "" : "s"} and updated config.json.`
          : "Scan complete. Check the Bridge Log if a device didn't reply.";
      setActiveReply(msg);
      appendLog({ role: "jarvis", text: msg, engine: "bridge" });
      playSfx("confirm", settingsRef.current.sfxEnabled);
    } catch {
      const msg = "Could not scan Tapo devices. Restart the Bridge with the latest jarvis_ui_bridge.py.";
      setActiveReply(msg);
      appendLog({ role: "system", text: msg, error: true });
      playSfx("error", settingsRef.current.sfxEnabled);
    } finally {
      setScanningTapo(false);
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      // ignore iframe restriction
    }
  };

  const handleLaunchScreensaver = async () => {
    if (typeof window !== "undefined" && window.jarvisDesktop?.launchScreensaver) {
      await window.jarvisDesktop.launchScreensaver();
      return;
    }
    setScreensaverRole("primary");
    setScreensaverActive(true);
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    } catch {
      // ignore iframe restriction
    }
  };

  const handleExitScreensaver = useCallback(async () => {
    const isWindowMode =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("screensaver") === "1";
    if (isWindowMode && window.jarvisDesktop?.exitScreensaver) {
      await window.jarvisDesktop.exitScreensaver();
      return;
    }
    setScreensaverActive(false);
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      // ignore
    }
  }, []);

  const handleCopySecondScreenUrl = async () => {
    const url = `${window.location.origin}${window.location.pathname}?screensaver=1&role=secondary`;
    try {
      await navigator.clipboard.writeText(url);
      setActiveReply("2nd screen link copied — open it on your laptop monitor and press F11.");
    } catch {
      setActiveReply(`Open ${url} on your other monitor.`);
    }
  };

  const handleOrbClick = () => {
    if (shutdownCountdown !== null) {
      setShutdownCountdown(null);
      setMode("standby");
      setActiveReply("Shutdown cancelled, sir.");
      playSfx("confirm", settings.sfxEnabled);
      return;
    }
    if (bridgeRef.current.connected) {
      const base = settingsRef.current.bridgeUrl.replace(/\/+$/, "");
      void fetch(`${base}/wake`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listen_now: true }),
      }).catch(() => {});
      setMode("listening");
      playSfx("wake", settings.sfxEnabled);
      return;
    }
    if (mode === "speaking") {
      interruptAll();
      return;
    }
    if (mode === "listening") {
      stopListening();
      return;
    }
    startListening();
  };

  const toggleWakeWord = () => {
    if (bridgeRef.current.connected) {
      const next = !(bridgeRef.current.wakeEnabled ?? true);
      const base = settingsRef.current.bridgeUrl.replace(/\/+$/, "");
      setBridge((p) => ({ ...p, wakeEnabled: next }));
      void fetch(`${base}/wake`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      }).catch(() => {});
      return;
    }
    setSettings((p) => ({ ...p, wakeWordEnabled: !p.wakeWordEnabled }));
  };

  const handleCopyDictation = async () => {
    if (!hardware.dictationText) return;
    try {
      await navigator.clipboard.writeText(hardware.dictationText);
      setCopiedDictation(true);
      setTimeout(() => setCopiedDictation(false), 1600);
    } catch {
      // ignore
    }
  };

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: "assistant", label: "Home" },
    { id: "home", label: "Devices" },
    { id: "routines", label: "Routines" },
    { id: "bridge", label: "Bridge" },
    { id: "settings", label: "Settings" },
  ];

  const homeLayout = settings.homeLayout || "focus";
  const colors = settings.customColors || DEFAULT_SETTINGS.customColors;
  const accentFg = getContrastingTextColor(colors.primary);
  const autoHideActive =
    view === "assistant" && homeLayout === "focus" && (settings.autoHideChrome ?? false);
  const showTopBar = !autoHideActive || topReveal || drawerOpen || transcriptOpen;
  const showBottomBar =
    !autoHideActive || bottomReveal || inputFocused || Boolean(inputText.trim()) || mode === "listening";

  const timeFormatted = now.toLocaleTimeString("en-IE", {
    hour: "numeric",
    minute: "2-digit",
    hour12: settings.timeFormat === "12h",
  });
  const dateFormatted = now.toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const handleStageMouseMove = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!autoHideActive) return;
    const h = ev.currentTarget.clientHeight || window.innerHeight;
    if (ev.clientY <= 86) setTopReveal(true);
    else if (ev.clientY > 110) setTopReveal(false);
    if (ev.clientY >= h - 108) setBottomReveal(true);
    else if (ev.clientY < h - 140 && !inputFocused && !inputText.trim()) setBottomReveal(false);
  };

  return (
    <div
      onMouseMove={handleStageMouseMove}
      onMouseLeave={() => {
        if (autoHideActive) {
          setTopReveal(false);
          if (!inputFocused && !inputText.trim()) setBottomReveal(false);
        }
      }}
      className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[var(--app-bg)] text-[var(--text-primary)] relative transition-colors duration-300"
    >
      {/* Drifting ambient color field for depth across Focus & Deck */}
      <div className="ambient-field" aria-hidden="true">
        <div className="ambient-orb-a" />
        <div className="ambient-orb-b" />
      </div>

      {/* Clean 3-Zone Header */}
      <header
        onMouseEnter={() => setTopReveal(true)}
        className={`fixed top-0 left-0 right-0 z-40 h-14 px-5 sm:px-8 flex items-center justify-between gap-8 transition-all duration-300 ${
          view === "assistant" && homeLayout === "focus"
            ? "bg-gradient-to-b from-[var(--app-bg)]/80 to-transparent"
            : "bg-[var(--app-bg)]/75 backdrop-blur-2xl border-b border-[var(--border)]"
        } ${
          showTopBar
            ? "opacity-100 translate-y-0 pointer-events-auto"
            : "opacity-0 -translate-y-2 pointer-events-none"
        }`}
      >
        {/* Zone 1: Brand wordmark */}
        <button
          type="button"
          onClick={() => setView("assistant")}
          className="font-display text-sm font-semibold tracking-[0.2em] uppercase text-[var(--text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Jarvis
        </button>

        {/* Clean Single-Line Nav Typography */}
        <nav className="flex items-center gap-4 sm:gap-7 overflow-x-auto no-scrollbar">
          {navItems.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`text-xs sm:text-[13px] whitespace-nowrap shrink-0 transition-colors cursor-pointer pb-0.5 ${
                  active
                    ? "text-[var(--accent)] font-medium border-b border-[var(--accent)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-b border-transparent"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Quiet Utility Icons */}
        <div className="flex items-center gap-1 shrink-0">
          <span className="hidden lg:inline text-xs font-mono-num text-[var(--text-tertiary)] mr-2">
            {timeFormatted}
          </span>
          <button
            type="button"
            onClick={() => {
              setTranscriptOpen((o) => !o);
              setDrawerOpen(false);
            }}
            aria-label="Conversation history"
            title="Transcript"
            className={`p-2 rounded-lg transition cursor-pointer ${
              transcriptOpen
                ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <MessageSquareText className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawerOpen((o) => !o);
              setTranscriptOpen(false);
            }}
            aria-label="Dictation and notes"
            title="Notes"
            className={`p-2 rounded-lg transition cursor-pointer ${
              drawerOpen
                ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            <NotebookPen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !settings.autoSpeak;
              setSettings((p) => ({ ...p, autoSpeak: next }));
              if (!next) stopSpeaking();
            }}
            aria-label={settings.autoSpeak ? "Mute voice" : "Unmute voice"}
            title={settings.autoSpeak ? "Voice on" : "Voice muted"}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
          >
            {settings.autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => void handleLaunchScreensaver()}
            aria-label="Launch screensaver"
            title="Screensaver (Ctrl+Alt+J in desktop app)"
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
          >
            <MonitorPlay className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="hidden sm:flex p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Content Stage */}
      <main
        className={`flex-1 min-h-0 overflow-hidden relative z-10 flex flex-col ${
          view === "assistant" && homeLayout === "focus" ? "pt-0" : "pt-14"
        }`}
      >
        {view === "assistant" && homeLayout === "focus" && (
          <div className="h-full w-full flex flex-col items-center justify-center px-6 relative select-none">
            {/* Subtle Workspace Mode Switcher (Focus Orb vs Command Deck) */}
            <div className="fixed top-16 left-1/2 -translate-x-1/2 z-20 inline-flex items-center p-1 rounded-xl bg-[var(--surface)]/70 border border-[var(--border)] backdrop-blur-xl">
              {(
                [
                  { id: "focus", label: "Focus" },
                  { id: "deck", label: "Deck" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSettings((p) => ({ ...p, homeLayout: opt.id }))}
                  className={`px-3.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                    homeLayout === opt.id
                      ? "bg-[var(--surface-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Ambient Time & Date */}
            <div className="text-center mb-2">
              <p className="font-display text-4xl sm:text-5xl font-medium tracking-tight font-mono-num text-[var(--text-primary)]/90 leading-none">
                {timeFormatted}
              </p>
              <p className="text-xs sm:text-sm text-[var(--text-tertiary)] mt-1.5 tracking-wide">
                {dateFormatted} · {settings.city}
              </p>
            </div>

            {/* Living Interactive Animated Orb Centerpiece */}
            <div className="w-[290px] h-[290px] sm:w-[370px] sm:h-[370px] lg:w-[440px] lg:h-[440px] flex items-center justify-center">
              <VoiceOrb
                mode={mode}
                colors={colors}
                orbStyle={settings.orbStyle || "reactor"}
                audioLevelRef={audioLevelRef}
                freqDataRef={freqDataRef}
                countdownSec={shutdownCountdown}
                maxSize={440}
                onClick={handleOrbClick}
              />
            </div>

            {/* Quiet Live Status & Reply */}
            <div className="mt-1 max-w-xl text-center min-h-[58px] flex flex-col items-center justify-start gap-1">
              {(interimText || mode !== "standby" || shutdownCountdown !== null) && (
                <p className="text-xs tracking-wide text-[var(--accent)]">
                  {interimText
                    ? `“${interimText}”`
                    : mode === "listening"
                    ? "Listening…"
                    : mode === "thinking"
                    ? "Thinking…"
                    : mode === "speaking"
                    ? "Speaking · Esc to stop"
                    : shutdownCountdown !== null
                    ? `Shutting down in ${shutdownCountdown}s · tap orb to cancel`
                    : ""}
                </p>
              )}
              <p className="font-display text-base sm:text-lg font-normal text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                {activeReply.replace(/```[\s\S]*?```/g, "[code] ").replace(/[*_`#]+/g, "")}
              </p>
              {(activeReply.length > 130 || activeReply.includes("```") || activeReply.includes("\n")) && (
                <button
                  type="button"
                  onClick={() => setTranscriptOpen(true)}
                  className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Read full answer
                </button>
              )}
            </div>

            {/* Sleek Glass Floating Command Bar */}
            <div
              onMouseEnter={() => setBottomReveal(true)}
              className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-2.5rem)] max-w-xl transition-all duration-300 ${
                showBottomBar
                  ? "opacity-100 translate-y-0 pointer-events-auto"
                  : "opacity-0 translate-y-2 pointer-events-none"
              }`}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCommand(inputText);
                }}
                className="apple-float rounded-2xl flex items-center gap-2 p-1.5 pl-2"
              >
                <button
                  type="button"
                  onClick={handleOrbClick}
                  aria-label={mode === "listening" ? "Stop listening" : "Push to talk"}
                  className="w-9 h-9 rounded-xl flex items-center justify-center transition cursor-pointer shrink-0"
                  style={{
                    background:
                      mode === "listening" ? "rgba(244, 63, 94, 0.16)" : "var(--surface-subtle)",
                    color: mode === "listening" ? "#f43f5e" : "var(--text-primary)",
                  }}
                >
                  {mode === "listening" ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                {(speechSupported || bridge.connected) && (
                  <button
                    type="button"
                    onClick={toggleWakeWord}
                    title={`Toggle "${settings.wakePhrase || "Hey Jarvis"}" wake word`}
                    aria-label={`Toggle ${settings.wakePhrase || "Hey Jarvis"} wake word`}
                    className="h-9 px-2.5 rounded-xl inline-flex items-center gap-1.5 text-xs transition cursor-pointer whitespace-nowrap shrink-0"
                    style={{
                      color: (
                        bridge.connected ? bridge.wakeEnabled ?? true : settings.wakeWordEnabled
                      )
                        ? "var(--accent)"
                        : "var(--text-tertiary)",
                    }}
                  >
                    <Radio className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Wake</span>
                  </button>
                )}

                <input
                  ref={inputRef}
                  value={inputText}
                  onFocus={() => {
                    setInputFocused(true);
                    setBottomReveal(true);
                  }}
                  onBlur={() => setInputFocused(false)}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Ask Jarvis… (or press /)"
                  className="flex-1 min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none px-1"
                />

                {mode === "speaking" || mode === "listening" ? (
                  <button
                    type="button"
                    onClick={interruptAll}
                    aria-label="Stop"
                    className="w-9 h-9 rounded-xl flex items-center justify-center bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 transition cursor-pointer shrink-0"
                  >
                    <Square className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!inputText.trim() || mode === "thinking"}
                    aria-label="Send"
                    className="w-9 h-9 rounded-xl flex items-center justify-center disabled:opacity-25 transition hover:brightness-110 cursor-pointer shrink-0"
                    style={{ background: "var(--accent)", color: accentFg }}
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                )}
              </form>
            </div>
          </div>
        )}

        {view === "assistant" && homeLayout === "deck" && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-4 sm:px-8 pt-4 flex items-center justify-between gap-4 shrink-0">
              <div className="inline-flex items-center p-1 rounded-xl bg-[var(--surface)]/75 border border-[var(--border)] backdrop-blur-xl">
                {(
                  [
                    { id: "focus", label: "Focus" },
                    { id: "deck", label: "Deck" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSettings((p) => ({ ...p, homeLayout: opt.id }))}
                    className={`px-3.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                      homeLayout === opt.id
                        ? "bg-[var(--surface-hover)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="hidden sm:block text-xs text-[var(--text-tertiary)] font-mono-num">
                {bridge.connected ? `${settings.laptopName} connected` : "Local preview"}
              </p>
            </div>

            <div className="flex-1 min-h-0">
              <CommandDeck
                mode={mode}
                colors={colors}
                settings={settings}
                hardware={hardware}
                bridge={bridge}
                routines={routines}
                runningRoutineId={runningRoutineId}
                activeReply={activeReply}
                interimText={interimText}
                inputText={inputText}
                timeFormatted={timeFormatted}
                dateFormatted={dateFormatted}
                shutdownCountdown={shutdownCountdown}
                speechSupported={speechSupported}
                audioLevelRef={audioLevelRef}
                freqDataRef={freqDataRef}
                scanningTapo={scanningTapo}
                onInputChange={setInputText}
                onSubmitCommand={(text) => void handleCommand(text)}
                onOrbClick={handleOrbClick}
                onInterrupt={interruptAll}
                onToggleWake={toggleWakeWord}
                onTogglePlug={() => executeAction({ type: "control_plug", args: { state: "toggle" } })}
                onToggleBulb={() => executeAction({ type: "control_bulb", args: { power: "toggle" } })}
                onBulbBrightness={(v) =>
                  executeAction({ type: "control_bulb", args: { power: "on", brightness: v } })
                }
                onBulbColor={(hex, name) => {
                  setHardware((p) => ({ ...p, bulbOn: true, bulbColor: hex, bulbColorName: name }));
                  void forwardToBridge({
                    type: "control_bulb",
                    args: { power: "on", color: name.toLowerCase() },
                  });
                  playSfx("toggle", settings.sfxEnabled);
                }}
                onRediscoverTapo={() => void handleRediscoverTapo()}
                onVolumeChange={(v) =>
                  executeAction({ type: "control_volume", args: { action: "set", level: v } })
                }
                onToggleMute={() =>
                  executeAction({
                    type: "control_volume",
                    args: { action: hardware.muted ? "unmute" : "mute" },
                  })
                }
                onSpotifyToggle={() =>
                  executeAction({
                    type: "control_spotify",
                    args: { action: hardware.spotifyPlaying ? "pause" : "resume" },
                  })
                }
                onSpotifyNext={() =>
                  executeAction({ type: "control_spotify", args: { action: "next" } })
                }
                onSpotifyPrev={() =>
                  executeAction({ type: "control_spotify", args: { action: "previous" } })
                }
                onLockLaptop={() =>
                  executeAction({ type: "laptop_power", args: { action: "lock" } })
                }
                onOpenBrowserTab={() =>
                  executeAction({ type: "open_website", args: { new_tab: true } })
                }
                onScreenshot={() => void handleCaptureScreenshot()}
                onShutdown={() =>
                  executeAction({ type: "laptop_power", args: { action: "shutdown" } })
                }
                onCancelShutdown={() =>
                  executeAction({ type: "laptop_power", args: { action: "cancel_shutdown" } })
                }
                onRunRoutine={(rt) => void runRoutine(rt)}
                onAddNote={(text) =>
                  setHardware((p) => ({
                    ...p,
                    notes: [{ id: `n-${Date.now()}`, text, createdAt: Date.now() }, ...p.notes],
                  }))
                }
                onOpenNotesDrawer={() => {
                  setDrawerOpen(true);
                  setTranscriptOpen(false);
                }}
              />
            </div>
          </div>
        )}

          {view === "home" && (
            <HomeView
              hardware={hardware}
              settings={settings}
              bridge={bridge}
              shutdownCountdown={shutdownCountdown}
              onTogglePlug={() => executeAction({ type: "control_plug", args: { state: "toggle" } })}
              onToggleBulb={() => executeAction({ type: "control_bulb", args: { power: "toggle" } })}
              onBulbBrightness={(v) =>
                executeAction({ type: "control_bulb", args: { power: "on", brightness: v } })
              }
              onBulbColor={(hex, name) => {
                setHardware((p) => ({ ...p, bulbOn: true, bulbColor: hex, bulbColorName: name }));
                void forwardToBridge({
                  type: "control_bulb",
                  args: { power: "on", color: name.toLowerCase() },
                });
                playSfx("toggle", settings.sfxEnabled);
              }}
              onVolumeChange={(v) =>
                executeAction({ type: "control_volume", args: { action: "set", level: v } })
              }
              onToggleMute={() =>
                executeAction({
                  type: "control_volume",
                  args: { action: hardware.muted ? "unmute" : "mute" },
                })
              }
              onSpotifyToggle={() =>
                executeAction({
                  type: "control_spotify",
                  args: { action: hardware.spotifyPlaying ? "pause" : "resume" },
                })
              }
              onSpotifyNext={() =>
                executeAction({ type: "control_spotify", args: { action: "next" } })
              }
              onSpotifyPrev={() =>
                executeAction({ type: "control_spotify", args: { action: "previous" } })
              }
              onLockLaptop={() =>
                executeAction({ type: "laptop_power", args: { action: "lock" } })
              }
              onOpenBrowserTab={() =>
                executeAction({ type: "open_website", args: { new_tab: true } })
              }
              onScreenshot={() => void handleCaptureScreenshot()}
              onShutdown={() =>
                executeAction({ type: "laptop_power", args: { action: "shutdown" } })
              }
              onCancelShutdown={() =>
                executeAction({ type: "laptop_power", args: { action: "cancel_shutdown" } })
              }
              onAddDevice={(dev) =>
                setHardware((p) => ({ ...p, customDevices: [...p.customDevices, dev] }))
              }
              onToggleCustomDevice={(id) =>
                setHardware((p) => ({
                  ...p,
                  customDevices: p.customDevices.map((d) => (d.id === id ? { ...d, on: !d.on } : d)),
                }))
              }
              onDeleteCustomDevice={(id) =>
                setHardware((p) => ({
                  ...p,
                  customDevices: p.customDevices.filter((d) => d.id !== id),
                }))
              }
            />
          )}

          {view === "routines" && (
            <RoutinesView
              routines={routines}
              runningRoutineId={runningRoutineId}
              onRunRoutine={(rt) => void runRoutine(rt)}
              onAddRoutine={(rt) => setRoutines((prev) => [...prev, rt])}
              onDeleteRoutine={(id) => setRoutines((prev) => prev.filter((r) => r.id !== id))}
            />
          )}

          {view === "bridge" && (
            <BridgeView
              settings={settings}
              bridge={bridge}
              scanningTapo={scanningTapo}
              onUpdateSettings={(patch) => setSettings((p) => ({ ...p, ...patch }))}
              onTestBridge={testBridge}
              onRediscoverTapo={handleRediscoverTapo}
            />
          )}

          {view === "settings" && (
            <SettingsView
              settings={settings}
              bridgeConnected={bridge.connected}
              browserVoices={browserVoices}
              onUpdateSettings={(patch) => setSettings((p) => ({ ...p, ...patch }))}
              onSyncBridgeSettings={(patch) => void syncBridgeSettings(patch)}
              onResetAll={() => {
                setSettings(DEFAULT_SETTINGS);
                setHardware(DEFAULT_HARDWARE);
                setRoutines(DEFAULT_ROUTINES);
                setLogs([{ id: "reset", role: "jarvis", text: "Defaults restored, sir.", timestamp: Date.now() }]);
                setActiveReply("Defaults restored, sir.");
                setShutdownCountdown(null);
                setMode("standby");
              }}
              onTestVoice={() => void speak("At your service, sir.", { force: true })}
            />
          )}

          {/* Slide-over Transcript Drawer */}
          {transcriptOpen && (
            <div className="fixed top-14 right-0 bottom-0 w-full sm:w-[480px] apple-float border-l border-[var(--border)] z-30 flex flex-col p-4 gap-3 animate-apple-in">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Transcript</h2>
                <button
                  type="button"
                  onClick={() => setTranscriptOpen(false)}
                  aria-label="Close transcript"
                  className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto apple-scroll space-y-2.5 pr-1">
                {logs.slice(-40).map((entry) => (
                  <div
                    key={entry.id}
                    className={`flex ${entry.role === "user" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        entry.role === "user"
                          ? ""
                          : entry.error
                          ? "bg-rose-500/12 text-rose-500"
                          : "bg-[var(--surface-subtle)] text-[var(--text-primary)]"
                      }`}
                      style={
                        entry.role === "user"
                          ? { background: "var(--accent)", color: accentFg }
                          : undefined
                      }
                    >
                      {entry.role === "jarvis" ? (
                        <MessageContent text={entry.text} />
                      ) : (
                        <p className="whitespace-pre-wrap">{entry.text}</p>
                      )}
                      {entry.sources && entry.sources.length > 0 && (
                        <div className="mt-2 pt-1.5 border-t border-[var(--border)] flex flex-wrap gap-x-2.5 gap-y-1">
                          {entry.sources.slice(0, 4).map((src, i) => (
                            <a
                              key={i}
                              href={src.url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] text-[var(--accent)] hover:underline inline-flex items-center gap-1"
                            >
                              <span className="truncate max-w-[180px]">{src.title || src.url}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                <div ref={logEndRef} />
              </div>
            </div>
          )}

          {/* Slide-over Dictation & Notes Drawer */}
          {drawerOpen && (
            <div className="fixed top-14 right-0 bottom-0 w-full sm:w-[320px] apple-float border-l border-[var(--border)] z-30 flex flex-col p-4 gap-3 animate-apple-in">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Dictation & Notes</h2>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close drawer"
                  className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <textarea
                value={hardware.dictationText}
                onChange={(e) => setHardware((p) => ({ ...p, dictationText: e.target.value }))}
                placeholder='Say "Type hello full stop thank you exclamation mark then press enter"…'
                className="flex-1 min-h-[140px] w-full resize-none rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] p-3 text-xs leading-relaxed text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)] apple-scroll"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyDictation()}
                  disabled={!hardware.dictationText}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-35 cursor-pointer"
                  style={{ background: "var(--accent)", color: accentFg }}
                >
                  {copiedDictation ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedDictation ? "Copied" : "Copy"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHardware((p) => ({ ...p, dictationText: "" }))}
                  disabled={!hardware.dictationText}
                  className="px-3.5 py-2 rounded-xl bg-[var(--surface-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-rose-500 disabled:opacity-35 cursor-pointer"
                >
                  Clear
                </button>
              </div>

              <div className="pt-3 border-t border-[var(--border)] space-y-2 max-h-[220px] overflow-y-auto apple-scroll">
                <h3 className="text-xs font-semibold text-[var(--text-secondary)]">Notes</h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = noteInput.trim();
                    if (!trimmed) return;
                    setHardware((p) => ({
                      ...p,
                      notes: [{ id: `n-${Date.now()}`, text: trimmed, createdAt: Date.now() }, ...p.notes],
                    }));
                    setNoteInput("");
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Add note…"
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)] cursor-pointer"
                  >
                    Add
                  </button>
                </form>
                {hardware.notes.map((n) => (
                  <div
                    key={n.id}
                    className="flex items-start justify-between gap-2 text-xs py-1.5 border-b border-[var(--border)] last:border-b-0"
                  >
                    <span className="text-[var(--text-primary)] leading-snug">{n.text}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setHardware((p) => ({ ...p, notes: p.notes.filter((x) => x.id !== n.id) }))
                      }
                      aria-label="Delete note"
                      className="text-[var(--text-tertiary)] hover:text-rose-500 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
      </main>

      {/* Lock Screen Overlay */}
      {hardware.locked && (
        <div className="fixed inset-0 z-50 bg-[var(--app-bg)]/95 backdrop-blur-2xl flex flex-col items-center justify-center gap-5 p-6">
          <div className="w-16 h-16 rounded-full bg-[var(--surface-subtle)] flex items-center justify-center text-[var(--text-primary)]">
            <Lock className="w-7 h-7" />
          </div>
          <div className="text-center">
            <h2 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
              {settings.laptopName} Locked
            </h2>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              Click below to return to Jarvis.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setHardware((p) => ({ ...p, locked: false }));
              playSfx("confirm", settings.sfxEnabled);
            }}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold text-white transition hover:brightness-110 cursor-pointer"
            style={{ background: "var(--accent)" }}
          >
            <Unlock className="w-4 h-4" />
            <span>Unlock</span>
          </button>
        </div>
      )}

      {/* Dual-Monitor Film-Style J.A.R.V.I.S. Screensaver */}
      {screensaverActive && (
        <ScreensaverOverlay
          role={screensaverRole}
          mode={mode}
          colors={colors}
          settings={settings}
          hardware={hardware}
          bridge={bridge}
          activeReply={activeReply}
          interimText={interimText}
          audioLevelRef={audioLevelRef}
          freqDataRef={freqDataRef}
          onSwitchRole={() =>
            setScreensaverRole((r) => (r === "primary" ? "secondary" : "primary"))
          }
          onExit={() => void handleExitScreensaver()}
          onOrbClick={handleOrbClick}
          onToggleWake={toggleWakeWord}
          onToggleAutoSpeak={() => {
            const next = !settings.autoSpeak;
            setSettings((p) => ({ ...p, autoSpeak: next }));
            if (!next) stopSpeaking();
          }}
          onOpenSecondDisplay={
            typeof window !== "undefined" && !window.jarvisDesktop?.launchScreensaver
              ? () => void handleCopySecondScreenUrl()
              : undefined
          }
        />
      )}
    </div>
  );
}
