export type AppearanceMode = "dark" | "light";

export type AccentColor = "blue" | "indigo" | "teal" | "amber" | "graphite";

export type AppView = "assistant" | "home" | "routines" | "bridge" | "settings";

export type OrbMode = "standby" | "listening" | "thinking" | "speaking" | "alert";

export type OrbStyle = "reactor" | "liquid" | "halo" | "classic" | "glass";

export type HomeLayout = "focus" | "deck";

export type FollowUpMode = "questions" | "always" | "never";

export type VoiceEngine = "piper" | "neural" | "browser";

export type ReasoningMode = "fast" | "balanced" | "deep";

export interface CustomColorway {
  bg: string;
  primary: string;
  secondary: string;
  text: string;
}

export interface ColorwayPreset {
  id: string;
  name: string;
  appearance: AppearanceMode;
  colors: CustomColorway;
}

export interface HudAction {
  type: string;
  args: Record<string, unknown>;
}

export interface GroundingSource {
  url: string;
  title?: string;
}

export interface LogEntry {
  id: string;
  role: "user" | "jarvis" | "system";
  text: string;
  timestamp: number;
  elapsedMs?: number;
  engine?: "instant" | "gemini" | "bridge";
  actions?: HudAction[];
  sources?: GroundingSource[];
  thinkingSummary?: string;
  spokenText?: string;
  error?: boolean;
}

export interface SpotifyTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  uri?: string;
}

export interface SmartDeviceCustom {
  id: string;
  name: string;
  kind: "plug" | "bulb" | "strip" | "fan";
  ip: string;
  on: boolean;
}

export interface RoutineStep {
  id: string;
  command: string;
  label: string;
}

export interface Routine {
  id: string;
  name: string;
  description: string;
  steps: RoutineStep[];
}

export interface JarvisSettings {
  appearance: AppearanceMode;
  accent: AccentColor;
  colorwayId: string;
  customColors: CustomColorway;
  orbStyle: OrbStyle;
  homeLayout?: HomeLayout;
  autoHideChrome: boolean;
  voiceEngine: VoiceEngine;
  neuralVoice: string;
  browserVoiceName: string;
  edgeVoice: string;
  whisperModel: "base.en" | "small.en";
  wakeSensitivity: number;
  pauseSeconds: number;
  wakePhrase?: string;
  wakeReply: string;
  askFirst: boolean;
  autoSpeak: boolean;
  sfxEnabled: boolean;
  wakeWordEnabled: boolean;
  followUpMode: FollowUpMode;
  timeFormat: "12h" | "24h";
  speechRate: number;
  plugIp: string;
  bulbIp: string;
  defaultBrowser: string;
  laptopName: string;
  city: string;
  bridgeUrl: string;
  reasoningMode?: ReasoningMode;
}

export interface HardwareState {
  plugOn: boolean;
  plugWatts: number;
  bulbOn: boolean;
  bulbBrightness: number;
  bulbColor: string;
  bulbColorName: string;
  volume: number;
  muted: boolean;
  locked: boolean;
  spotifyPlaying: boolean;
  spotifyIndex: number;
  spotifyProgressSec: number;
  spotifyQueue: SpotifyTrack[];
  customDevices: SmartDeviceCustom[];
  dictationText: string;
  notes: Array<{ id: string; text: string; createdAt: number }>;
  lastScreenshotUrl: string | null;
}

export interface BridgeStatus {
  connected: boolean;
  message: string;
  mode?: OrbMode;
  wakeEnabled?: boolean;
  wakePhrase?: string;
  lastUser?: string;
  lastReply?: string;
  lastEventSeq?: number;
  piperReady?: boolean;
  groqConfigured?: boolean;
  geminiConfigured?: boolean;
  spotifyConfigured?: boolean;
  telegramConfigured?: boolean;
  plugConnected?: boolean;
  bulbConnected?: boolean;
  plugIp?: string;
  bulbIp?: string;
  reasoningMode?: ReasoningMode;
  brainModel?: string;
  recentLogs?: string[];
  laptop?: string;
}
