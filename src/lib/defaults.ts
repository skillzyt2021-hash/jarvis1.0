import type { ColorwayPreset, HardwareState, JarvisSettings, Routine, SpotifyTrack } from "../types";

export const COLORWAY_PRESETS: ColorwayPreset[] = [
  {
    id: "stark-amber",
    name: "Stark Amber",
    appearance: "dark",
    colors: {
      bg: "#070706",
      primary: "#f5a524",
      secondary: "#ffd166",
      text: "#f6f3ee",
    },
  },
  {
    id: "obsidian-blue",
    name: "Obsidian Blue",
    appearance: "dark",
    colors: {
      bg: "#07080c",
      primary: "#3b82f6",
      secondary: "#38bdf8",
      text: "#f4f6fa",
    },
  },
  {
    id: "stealth-graphite",
    name: "Stealth Graphite",
    appearance: "dark",
    colors: {
      bg: "#0a0a0b",
      primary: "#e5e5e7",
      secondary: "#8e8e93",
      text: "#f5f5f7",
    },
  },
  {
    id: "arc-teal",
    name: "Arc Teal",
    appearance: "dark",
    colors: {
      bg: "#060b0d",
      primary: "#22d3ee",
      secondary: "#0ea5e9",
      text: "#f0f9ff",
    },
  },
  {
    id: "crimson-noir",
    name: "Crimson Noir",
    appearance: "dark",
    colors: {
      bg: "#0b0607",
      primary: "#f43f5e",
      secondary: "#fb923c",
      text: "#faf4f5",
    },
  },
  {
    id: "emerald-glass",
    name: "Emerald Glass",
    appearance: "dark",
    colors: {
      bg: "#060b08",
      primary: "#34d399",
      secondary: "#2dd4bf",
      text: "#f0fdf7",
    },
  },
  {
    id: "porcelain-light",
    name: "Porcelain",
    appearance: "light",
    colors: {
      bg: "#f5f5f7",
      primary: "#0071e3",
      secondary: "#5e5ce6",
      text: "#1d1d1f",
    },
  },
];

// Matches COLOURS dict from user's working jarvis.py
export const BULB_COLOR_PRESETS: Array<{ name: string; hex: string }> = [
  { name: "Red", hex: "#ff453a" },
  { name: "Orange", hex: "#ff9f0a" },
  { name: "Yellow", hex: "#ffd60a" },
  { name: "Green", hex: "#30d158" },
  { name: "Blue", hex: "#0a84ff" },
  { name: "Purple", hex: "#bf5af2" },
  { name: "Pink", hex: "#ff375f" },
  { name: "White", hex: "#f5f5f7" },
];

export const EDGE_TTS_VOICES = [
  { id: "en-GB-RyanNeural", label: "Ryan — British Male (Default)" },
  { id: "en-GB-ThomasNeural", label: "Thomas — British Male" },
  { id: "en-GB-SoniaNeural", label: "Sonia — British Female" },
  { id: "en-IE-ConnorNeural", label: "Connor — Irish Male" },
  { id: "en-IE-EmilyNeural", label: "Emily — Irish Female" },
  { id: "en-US-GuyNeural", label: "Guy — American Male" },
];

export const DEFAULT_SPOTIFY_QUEUE: SpotifyTrack[] = [
  {
    id: "passionfruit",
    title: "Passionfruit",
    artist: "Drake",
    album: "More Life",
    durationSec: 298,
    uri: "https://open.spotify.com/search/Passionfruit%20Drake",
  },
  {
    id: "doing-it-wrong",
    title: "Doing It Wrong",
    artist: "Drake",
    album: "Take Care",
    durationSec: 265,
    uri: "https://open.spotify.com/search/Doing%20It%20Wrong%20Drake",
  },
  {
    id: "marvins-room",
    title: "Marvins Room",
    artist: "Drake",
    album: "Take Care",
    durationSec: 347,
    uri: "https://open.spotify.com/search/Marvins%20Room%20Drake",
  },
];

export const DEFAULT_SETTINGS: JarvisSettings = {
  appearance: "dark",
  accent: "amber",
  colorwayId: "stark-amber",
  customColors: {
    bg: "#070706",
    primary: "#f5a524",
    secondary: "#ffd166",
    text: "#f6f3ee",
  },
  orbStyle: "reactor",
  homeLayout: "focus",
  autoHideChrome: false,
  voiceEngine: "piper",
  neuralVoice: "Charon",
  browserVoiceName: "",
  edgeVoice: "en-GB-RyanNeural",
  whisperModel: "base.en",
  wakeSensitivity: 0.5,
  pauseSeconds: 0.6,
  wakePhrase: "Hey Jarvis",
  wakeReply: "Yes, sir?",
  askFirst: false,
  autoSpeak: true,
  sfxEnabled: true,
  wakeWordEnabled: true,
  followUpMode: "questions",
  timeFormat: "12h",
  speechRate: 1.0,
  plugIp: "192.168.1.53",
  bulbIp: "192.168.1.29",
  defaultBrowser: "vivaldi",
  laptopName: "CarlasLaptop",
  city: "Dublin",
  bridgeUrl: "http://127.0.0.1:8765",
  reasoningMode: "balanced",
};

export const DEFAULT_HARDWARE: HardwareState = {
  plugOn: true,
  plugWatts: 42.6,
  bulbOn: true,
  bulbBrightness: 68,
  bulbColor: "#0a84ff",
  bulbColorName: "Blue",
  volume: 55,
  muted: false,
  locked: false,
  spotifyPlaying: false,
  spotifyIndex: 0,
  spotifyProgressSec: 47,
  spotifyQueue: DEFAULT_SPOTIFY_QUEUE,
  customDevices: [],
  dictationText: "",
  notes: [
    {
      id: "note-initial",
      text: "Verify Tapo bulb IP 192.168.1.29 and wall switch power if it times out.",
      createdAt: Date.now() - 1000 * 60 * 30,
    },
  ],
  lastScreenshotUrl: null,
};

export const DEFAULT_ROUTINES: Routine[] = [
  {
    id: "night-mode",
    name: "Night Mode",
    description: "Turn off the plug and bulb, lower volume, and pause Spotify.",
    steps: [
      { id: "nm-1", command: "turn off the bulb", label: "Bulb off" },
      { id: "nm-2", command: "turn off the plug", label: "Plug off" },
      { id: "nm-3", command: "set volume to 15", label: "Volume 15%" },
      { id: "nm-4", command: "pause music", label: "Pause Spotify" },
    ],
  },
  {
    id: "focus-desk",
    name: "Focus Desk",
    description: "Plug on, crisp white light at 85%, calm volume, and a new Vivaldi tab.",
    steps: [
      { id: "fd-1", command: "turn on the plug", label: "Plug on" },
      { id: "fd-2", command: "make the bulb white at 85 percent", label: "Bulb white 85%" },
      { id: "fd-3", command: "set volume to 30", label: "Volume 30%" },
      { id: "fd-4", command: "open a new tab", label: "New Vivaldi tab" },
    ],
  },
  {
    id: "drake-chill",
    name: "Evening Music",
    description: "Soft purple lighting, plug on, and start Passionfruit by Drake.",
    steps: [
      { id: "dc-1", command: "turn on the plug", label: "Plug on" },
      { id: "dc-2", command: "make the bulb purple at 35 percent", label: "Bulb purple 35%" },
      { id: "dc-3", command: "set volume to 65", label: "Volume 65%" },
      { id: "dc-4", command: "play Passionfruit by Drake", label: "Play Passionfruit" },
    ],
  },
  {
    id: "desk-bright",
    name: "Full Bright",
    description: "Turn everything on at full brightness for daytime work.",
    steps: [
      { id: "db-1", command: "turn on the plug", label: "Plug on" },
      { id: "db-2", command: "make the bulb white at 100 percent", label: "Bulb white 100%" },
      { id: "db-3", command: "set volume to 50", label: "Volume 50%" },
    ],
  },
];

export const QUICK_PROMPTS = [
  "Turn on the plug",
  "Make the bulb blue at 30%",
  "Play Passionfruit by Drake",
  "What's the weather in Dublin?",
  "New Vivaldi tab",
  "What time is it?",
];

export const WORKING_JARVIS_FILES = [
  { name: "jarvis.py", role: "Core voice loop, Tapo, Spotify, Vivaldi, Groq/Gemini/Ollama brains" },
  { name: "screen.py", role: "Windows UI Automation guide, red ring pointer, dictation & clicker" },
  { name: "phone.py", role: "Private Telegram bot remote control & screenshots" },
  { name: "en_GB-jarvis-high.onnx", role: "Offline Piper British voice model (.json attached)" },
  { name: "config.json", role: "Local credentials & device IPs (never loaded into this web app)" },
  { name: "setup.bat / update.bat", role: "Python 3.12 venv, Ollama qwen2.5:3b, openWakeWord, Whisper" },
  { name: "voice.bat / smart.bat / spotify.bat / screen.bat", role: "Feature module installers" },
  { name: "start.bat / phone.bat", role: "Windows console launchers" },
];

export function resolveColorHex(input: string): { hex: string; name: string } | null {
  const cleaned = input.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/i.test(cleaned)) {
    return { hex: cleaned, name: cleaned.toUpperCase() };
  }
  const map: Record<string, { hex: string; name: string }> = {
    red: { hex: "#ff453a", name: "Red" },
    orange: { hex: "#ff9f0a", name: "Orange" },
    yellow: { hex: "#ffd60a", name: "Yellow" },
    green: { hex: "#30d158", name: "Green" },
    blue: { hex: "#0a84ff", name: "Blue" },
    cyan: { hex: "#30b0c7", name: "Cyan" },
    purple: { hex: "#bf5af2", name: "Purple" },
    pink: { hex: "#ff375f", name: "Pink" },
    white: { hex: "#f5f5f7", name: "White" },
    warm: { hex: "#ffd89b", name: "Warm" },
  };
  return map[cleaned] ?? null;
}
