import { useState } from "react";
import {
  ArrowUp,
  Camera,
  ExternalLink,
  Lightbulb,
  Lock,
  Mic,
  MicOff,
  Monitor,
  NotebookPen,
  Pause,
  Play,
  PlugZap,
  Power,
  Radar,
  Radio,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  BridgeStatus,
  CustomColorway,
  HardwareState,
  JarvisSettings,
  OrbMode,
  Routine,
} from "../types";
import { BULB_COLOR_PRESETS } from "../lib/defaults";
import { getContrastingTextColor, hexToRgb } from "../lib/theme";
import { VoiceOrb } from "./VoiceOrb";

interface CommandDeckProps {
  mode: OrbMode;
  colors: CustomColorway;
  settings: JarvisSettings;
  hardware: HardwareState;
  bridge: BridgeStatus;
  routines: Routine[];
  runningRoutineId: string | null;
  activeReply: string;
  interimText: string;
  inputText: string;
  timeFormatted: string;
  dateFormatted: string;
  shutdownCountdown: number | null;
  speechSupported: boolean;
  audioLevelRef: React.MutableRefObject<number>;
  freqDataRef: React.MutableRefObject<Uint8Array | null>;
  scanningTapo: boolean;
  onInputChange: (v: string) => void;
  onSubmitCommand: (text: string) => void;
  onOrbClick: () => void;
  onInterrupt: () => void;
  onToggleWake: () => void;
  onTogglePlug: () => void;
  onToggleBulb: () => void;
  onBulbBrightness: (val: number) => void;
  onBulbColor: (hex: string, name: string) => void;
  onRediscoverTapo: () => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onSpotifyToggle: () => void;
  onSpotifyNext: () => void;
  onSpotifyPrev: () => void;
  onLockLaptop: () => void;
  onOpenBrowserTab: () => void;
  onScreenshot: () => void;
  onShutdown: () => void;
  onCancelShutdown: () => void;
  onRunRoutine: (routine: Routine) => void;
  onAddNote: (text: string) => void;
  onOpenNotesDrawer: () => void;
}

export function CommandDeck({
  mode,
  colors,
  settings,
  hardware,
  bridge,
  routines,
  runningRoutineId,
  activeReply,
  interimText,
  inputText,
  timeFormatted,
  dateFormatted,
  shutdownCountdown,
  speechSupported,
  audioLevelRef,
  freqDataRef,
  scanningTapo,
  onInputChange,
  onSubmitCommand,
  onOrbClick,
  onInterrupt,
  onToggleWake,
  onTogglePlug,
  onToggleBulb,
  onBulbBrightness,
  onBulbColor,
  onRediscoverTapo,
  onVolumeChange,
  onToggleMute,
  onSpotifyToggle,
  onSpotifyNext,
  onSpotifyPrev,
  onLockLaptop,
  onOpenBrowserTab,
  onScreenshot,
  onShutdown,
  onCancelShutdown,
  onRunRoutine,
  onAddNote,
  onOpenNotesDrawer,
}: CommandDeckProps) {
  const [noteDraft, setNoteDraft] = useState("");
  const accentFg = getContrastingTextColor(colors.primary);
  const track = hardware.spotifyQueue[hardware.spotifyIndex] ?? hardware.spotifyQueue[0];
  const progressPct = track ? Math.min(100, (hardware.spotifyProgressSec / track.durationSec) * 100) : 0;

  const [br, bg, bb] = hexToRgb(hardware.bulbColor, [34, 211, 238]);
  const bulbGlowAlpha = hardware.bulbOn ? 0.08 + (hardware.bulbBrightness / 100) * 0.2 : 0;
  const wakeOn = bridge.connected ? bridge.wakeEnabled ?? true : settings.wakeWordEnabled;

  const submitNote = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = noteDraft.trim();
    if (!trimmed) return;
    onAddNote(trimmed);
    setNoteDraft("");
  };

  return (
    <div className="h-full overflow-y-auto apple-scroll px-4 sm:px-8 pt-4 pb-10">
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 animate-apple-in">
        {/* Hero Assistant Core Card */}
        <section className="lg:col-span-7 apple-card rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5 relative overflow-hidden">
          <div className="flex items-start justify-between gap-4 relative z-10">
            <div>
              <p className="font-display text-3xl sm:text-4xl font-semibold tracking-tight font-mono-num text-[var(--text-primary)] leading-none">
                {timeFormatted}
              </p>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1.5">
                {dateFormatted} · {settings.city}
              </p>
            </div>
            {(speechSupported || bridge.connected) && (
              <button
                type="button"
                onClick={onToggleWake}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer whitespace-nowrap shrink-0"
                style={{
                  background: wakeOn ? "var(--accent-soft)" : "var(--surface-subtle)",
                  color: wakeOn ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{wakeOn ? "Wake on" : "Wake off"}</span>
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-5 relative z-10">
            <div className="w-[168px] h-[168px] sm:w-[190px] sm:h-[190px] shrink-0">
              <VoiceOrb
                mode={mode}
                colors={colors}
                orbStyle={settings.orbStyle || "reactor"}
                audioLevelRef={audioLevelRef}
                freqDataRef={freqDataRef}
                countdownSec={shutdownCountdown}
                maxSize={196}
                onClick={onOrbClick}
              />
            </div>

            <div className="flex-1 min-w-0 text-center sm:text-left space-y-2">
              <p className="text-xs text-[var(--text-tertiary)]">
                {interimText
                  ? `“${interimText}”`
                  : mode === "listening"
                  ? "Listening…"
                  : mode === "thinking"
                  ? "Thinking…"
                  : mode === "speaking"
                  ? "Speaking · Esc to stop"
                  : shutdownCountdown !== null
                  ? `Shutdown in ${shutdownCountdown}s`
                  : bridge.connected
                  ? `Linked to ${settings.laptopName}`
                  : "Ready"}
              </p>
              <p className="font-display text-lg sm:text-xl font-medium text-[var(--text-primary)] leading-snug line-clamp-3">
                {activeReply}
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitCommand(inputText);
            }}
            className="flex items-center gap-2 rounded-2xl bg-[var(--surface-subtle)] border border-[var(--border)] p-1.5 pl-2 relative z-10"
          >
            <button
              type="button"
              onClick={onOrbClick}
              aria-label={mode === "listening" ? "Stop listening" : "Push to talk"}
              className="w-9 h-9 rounded-xl flex items-center justify-center transition cursor-pointer shrink-0"
              style={{
                background: mode === "listening" ? "rgba(244, 63, 94, 0.16)" : "var(--surface-hover)",
                color: mode === "listening" ? "#f43f5e" : "var(--text-primary)",
              }}
            >
              {mode === "listening" ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              value={inputText}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder="Ask Jarvis or control your room…"
              className="flex-1 min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none px-1.5"
            />
            {mode === "speaking" || mode === "listening" ? (
              <button
                type="button"
                onClick={onInterrupt}
                aria-label="Stop"
                className="w-9 h-9 rounded-xl flex items-center justify-center bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 transition cursor-pointer shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!inputText.trim() || mode === "thinking"}
                aria-label="Send command"
                className="w-9 h-9 rounded-xl flex items-center justify-center disabled:opacity-30 transition hover:brightness-110 cursor-pointer shrink-0"
                style={{ background: "var(--accent)", color: accentFg }}
              >
                <ArrowUp className="w-4 h-4" />
              </button>
            )}
          </form>
        </section>

        {/* Contextual Ambient Tapo Bulb Card */}
        <section
          className="lg:col-span-5 apple-card rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5 relative overflow-hidden transition-all duration-300"
          style={{
            backgroundImage: hardware.bulbOn
              ? `radial-gradient(circle at 85% 15%, rgba(${br}, ${bg}, ${bb}, ${bulbGlowAlpha}) 0%, transparent 62%)`
              : undefined,
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <div
                className="w-11 h-11 rounded-2xl flex items-center justify-center transition-all shrink-0"
                style={{
                  background: hardware.bulbOn ? hardware.bulbColor : "var(--surface-subtle)",
                  color:
                    hardware.bulbOn && hardware.bulbColor.toLowerCase() === "#f5f5f7"
                      ? "#14171f"
                      : hardware.bulbOn
                      ? "#ffffff"
                      : "var(--text-secondary)",
                  boxShadow: hardware.bulbOn ? `0 8px 26px rgba(${br}, ${bg}, ${bb}, 0.45)` : "none",
                }}
              >
                <Lightbulb className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Room Bulb
                </h2>
                <p className="text-xs text-[var(--text-secondary)] font-mono-num">
                  {hardware.bulbOn
                    ? `${hardware.bulbColorName} · ${hardware.bulbBrightness}%`
                    : "Off"}{" "}
                  · {bridge.bulbIp || settings.bulbIp}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onToggleBulb}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
              style={{
                background: hardware.bulbOn ? "var(--accent)" : "var(--surface-subtle)",
                color: hardware.bulbOn ? accentFg : "var(--text-secondary)",
              }}
            >
              {hardware.bulbOn ? "On" : "Off"}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Brightness</span>
              <span className="font-mono-num text-[var(--text-primary)]">{hardware.bulbBrightness}%</span>
            </div>
            <input
              type="range"
              min={5}
              max={100}
              value={hardware.bulbBrightness}
              onChange={(e) => onBulbBrightness(Number(e.target.value))}
              aria-label="Bulb brightness"
              className="apple-slider"
            />
          </div>

          <div className="grid grid-cols-8 gap-2">
            {BULB_COLOR_PRESETS.map((preset) => {
              const active =
                hardware.bulbOn &&
                hardware.bulbColor.toLowerCase() === preset.hex.toLowerCase();
              return (
                <button
                  key={preset.name}
                  type="button"
                  title={preset.name}
                  aria-label={`Set bulb to ${preset.name}`}
                  onClick={() => onBulbColor(preset.hex, preset.name)}
                  className={`h-8 rounded-full transition-transform cursor-pointer hover:scale-105 ${
                    active
                      ? "ring-2 ring-offset-2 ring-offset-[var(--app-bg)] ring-[var(--accent)] scale-105"
                      : "border border-white/15"
                  }`}
                  style={{ backgroundColor: preset.hex }}
                />
              );
            })}
          </div>
        </section>

        {/* Tapo Smart Plug + Self-Healing Discovery */}
        <section className="lg:col-span-4 apple-card rounded-3xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <button
              type="button"
              onClick={onTogglePlug}
              className="flex items-center gap-3.5 text-left cursor-pointer group"
            >
              <div
                className="w-11 h-11 rounded-2xl flex items-center justify-center transition-all shrink-0"
                style={{
                  background: hardware.plugOn ? "var(--accent)" : "var(--surface-subtle)",
                  color: hardware.plugOn ? accentFg : "var(--text-secondary)",
                }}
              >
                <PlugZap className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors">
                  Smart Plug
                </h2>
                <p className="text-xs text-[var(--text-secondary)] font-mono-num">
                  {hardware.plugOn ? `On · ${hardware.plugWatts.toFixed(1)} W` : "Off"} ·{" "}
                  {bridge.plugIp || settings.plugIp}
                </p>
              </div>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border)]">
            <button
              type="button"
              onClick={onTogglePlug}
              className="px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer"
              style={{
                background: hardware.plugOn ? "var(--accent-soft)" : "var(--surface-subtle)",
                color: hardware.plugOn ? "var(--accent)" : "var(--text-primary)",
              }}
            >
              {hardware.plugOn ? "Turn off" : "Turn on"}
            </button>
            <button
              type="button"
              disabled={scanningTapo || !bridge.connected}
              onClick={onRediscoverTapo}
              title="Scan Wi-Fi and auto-update Tapo IPs"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40 transition cursor-pointer whitespace-nowrap"
            >
              <Radar className={`w-3.5 h-3.5 ${scanningTapo ? "animate-spin" : ""}`} />
              <span>{scanningTapo ? "Scanning…" : "Auto-find IPs"}</span>
            </button>
          </div>
        </section>

        {/* Spotify Now Playing */}
        <section className="lg:col-span-4 apple-card rounded-3xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-[var(--text-tertiary)]">Spotify</p>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate mt-0.5">
                {track?.title}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] truncate">{track?.artist}</p>
            </div>
            {track?.uri && (
              <a
                href={track.uri}
                target="_blank"
                rel="noreferrer"
                aria-label="Open in Spotify"
                className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--surface-hover)] transition shrink-0"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            )}
          </div>

          <div className="space-y-3">
            <div className="h-1.5 rounded-full bg-[var(--surface-hover)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${progressPct}%`, background: "var(--accent)" }}
              />
            </div>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={onSpotifyPrev}
                aria-label="Previous track"
                className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onSpotifyToggle}
                aria-label={hardware.spotifyPlaying ? "Pause" : "Play"}
                className="w-10 h-10 rounded-full flex items-center justify-center transition hover:brightness-110 cursor-pointer"
                style={{ background: "var(--accent)", color: accentFg }}
              >
                {hardware.spotifyPlaying ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4 ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={onSpotifyNext}
                aria-label="Next track"
                className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>

        {/* Laptop Quick Controls */}
        <section className="lg:col-span-4 apple-card rounded-3xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                {settings.laptopName}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] font-mono-num">
                Volume {hardware.muted ? "Muted" : `${hardware.volume}%`}
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={hardware.muted ? "Unmute" : "Mute"}
              className="p-2 rounded-xl bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
            >
              {hardware.muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>

          <input
            type="range"
            min={0}
            max={100}
            value={hardware.muted ? 0 : hardware.volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            aria-label="System volume"
            className="apple-slider"
          />

          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={onLockLaptop}
              className="flex flex-col items-center gap-1 py-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] text-[11px] font-medium text-[var(--text-primary)] transition cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>Lock</span>
            </button>
            <button
              type="button"
              onClick={onOpenBrowserTab}
              className="flex flex-col items-center gap-1 py-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] text-[11px] font-medium text-[var(--text-primary)] transition cursor-pointer capitalize"
            >
              <Monitor className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>Tab</span>
            </button>
            <button
              type="button"
              onClick={onScreenshot}
              className="flex flex-col items-center gap-1 py-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] text-[11px] font-medium text-[var(--text-primary)] transition cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
              <span>Snap</span>
            </button>
            {shutdownCountdown !== null ? (
              <button
                type="button"
                onClick={onCancelShutdown}
                className="flex flex-col items-center gap-1 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-[11px] font-semibold text-rose-500 transition cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
                <span>{shutdownCountdown}s</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onShutdown}
                className="flex flex-col items-center gap-1 py-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-rose-500/15 text-[11px] font-medium text-rose-500 transition cursor-pointer"
              >
                <Power className="w-3.5 h-3.5" />
                <span>Power</span>
              </button>
            )}
          </div>
        </section>

        {/* One-Tap Routines */}
        <section className="lg:col-span-7 apple-card rounded-3xl p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Routines
            </h2>
            <span className="text-xs text-[var(--text-tertiary)] font-mono-num">
              {routines.length} saved
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {routines.slice(0, 4).map((rt) => {
              const running = runningRoutineId === rt.id;
              return (
                <button
                  key={rt.id}
                  type="button"
                  disabled={running}
                  onClick={() => onRunRoutine(rt)}
                  className="p-3.5 rounded-2xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-left transition cursor-pointer disabled:opacity-60"
                >
                  <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {running ? "Running…" : rt.name}
                  </p>
                  <p className="text-[11px] text-[var(--text-tertiary)] mt-1 font-mono-num">
                    {rt.steps.length} steps
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Quick Note Peek */}
        <section className="lg:col-span-5 apple-card rounded-3xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Quick Note
            </h2>
            <button
              type="button"
              onClick={onOpenNotesDrawer}
              className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] transition cursor-pointer"
            >
              <NotebookPen className="w-3.5 h-3.5" />
              <span>All notes</span>
            </button>
          </div>
          {hardware.notes[0] && (
            <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
              {hardware.notes[0].text}
            </p>
          )}
          <form onSubmit={submitNote} className="flex items-center gap-2">
            <input
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Capture a quick thought…"
              className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              disabled={!noteDraft.trim()}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-35 transition hover:brightness-110 cursor-pointer shrink-0"
              style={{ background: "var(--accent)", color: accentFg }}
            >
              Save
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
