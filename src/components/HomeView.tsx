import { useState } from "react";
import {
  Camera,
  ExternalLink,
  Lightbulb,
  Lock,
  Monitor,
  Pause,
  Play,
  PlugZap,
  Plus,
  Power,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { BridgeStatus, HardwareState, JarvisSettings, SmartDeviceCustom } from "../types";
import { BULB_COLOR_PRESETS } from "../lib/defaults";

interface HomeViewProps {
  hardware: HardwareState;
  settings: JarvisSettings;
  bridge: BridgeStatus;
  shutdownCountdown: number | null;
  onTogglePlug: () => void;
  onToggleBulb: () => void;
  onBulbBrightness: (val: number) => void;
  onBulbColor: (hex: string, name: string) => void;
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
  onAddDevice: (device: SmartDeviceCustom) => void;
  onToggleCustomDevice: (id: string) => void;
  onDeleteCustomDevice: (id: string) => void;
}

export function HomeView({
  hardware,
  settings,
  bridge,
  shutdownCountdown,
  onTogglePlug,
  onToggleBulb,
  onBulbBrightness,
  onBulbColor,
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
  onAddDevice,
  onToggleCustomDevice,
  onDeleteCustomDevice,
}: HomeViewProps) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<SmartDeviceCustom["kind"]>("plug");
  const [ip, setIp] = useState("192.168.1.");

  const track = hardware.spotifyQueue[hardware.spotifyIndex] ?? hardware.spotifyQueue[0];
  const progressPct = track ? Math.min(100, (hardware.spotifyProgressSec / track.durationSec) * 100) : 0;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !ip.trim()) return;
    onAddDevice({
      id: `dev-${Date.now()}`,
      name: name.trim(),
      kind,
      ip: ip.trim(),
      on: false,
    });
    setName("");
    setIp("192.168.1.");
  };

  return (
    <div className="h-full overflow-y-auto apple-scroll px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 animate-apple-in">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
              Home & Laptop
            </h1>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              {bridge.connected
                ? `Connected to ${settings.laptopName} via local bridge.`
                : "Controls update immediately here. Connect Bridge to drive your real Tapo devices and Windows laptop."}
            </p>
          </div>
          <span className="text-xs font-mono-num text-[var(--text-tertiary)]">
            {settings.plugIp} · {settings.bulbIp}
          </span>
        </div>

        {/* Apple Home–style tile grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Smart Plug tile */}
          <button
            type="button"
            onClick={onTogglePlug}
            className="apple-card rounded-2xl p-5 text-left transition-all hover:scale-[1.008] cursor-pointer flex items-center justify-between gap-4"
            style={
              hardware.plugOn
                ? { borderColor: "rgba(var(--accent-rgb), 0.35)" }
                : undefined
            }
          >
            <div className="flex items-center gap-4">
              <div
                className="w-12 h-12 rounded-2xl flex items-center justify-center transition-colors shrink-0"
                style={{
                  background: hardware.plugOn ? "var(--accent)" : "var(--surface-subtle)",
                  color: hardware.plugOn ? "#ffffff" : "var(--text-secondary)",
                }}
              >
                <PlugZap className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Tapo Plug</h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5 font-mono-num">
                  {hardware.plugOn ? `On · ${hardware.plugWatts.toFixed(1)} W` : "Off"} · {settings.plugIp}
                </p>
              </div>
            </div>
            <span
              className="text-xs font-semibold px-3 py-1 rounded-full shrink-0"
              style={{
                background: hardware.plugOn ? "var(--accent-soft)" : "var(--surface-subtle)",
                color: hardware.plugOn ? "var(--accent)" : "var(--text-secondary)",
              }}
            >
              {hardware.plugOn ? "On" : "Off"}
            </span>
          </button>

          {/* Spotify Mini-Player Tile */}
          <div className="apple-card rounded-2xl p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-[var(--text-secondary)]">Spotify</p>
                <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
                  {track?.title}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] truncate">
                  {track?.artist} · {track?.album}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onSpotifyPrev}
                  aria-label="Previous track"
                  className="p-2 rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition cursor-pointer"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onSpotifyToggle}
                  aria-label={hardware.spotifyPlaying ? "Pause" : "Play"}
                  className="w-10 h-10 rounded-full flex items-center justify-center text-white transition hover:brightness-110 cursor-pointer"
                  style={{ background: "var(--accent)" }}
                >
                  {hardware.spotifyPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </button>
                <button
                  type="button"
                  onClick={onSpotifyNext}
                  aria-label="Next track"
                  className="p-2 rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] transition cursor-pointer"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex-1 h-1.5 rounded-full bg-[var(--surface-hover)] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${progressPct}%`, background: "var(--accent)" }}
                />
              </div>
              {track?.uri && (
                <a
                  href={track.uri}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--accent)] inline-flex items-center gap-1 whitespace-nowrap"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>

          {/* Tapo Bulb Expanded Tile */}
          <div className="apple-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center transition-all shrink-0"
                  style={{
                    background: hardware.bulbOn ? hardware.bulbColor : "var(--surface-subtle)",
                    color:
                      hardware.bulbOn && hardware.bulbColor.toLowerCase() === "#f5f5f7"
                        ? "#1d1d1f"
                        : hardware.bulbOn
                        ? "#ffffff"
                        : "var(--text-secondary)",
                    boxShadow: hardware.bulbOn ? `0 8px 24px ${hardware.bulbColor}55` : "none",
                  }}
                >
                  <Lightbulb className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">Tapo Bulb</h2>
                  <p className="text-xs text-[var(--text-secondary)] font-mono-num">
                    {hardware.bulbOn
                      ? `${hardware.bulbColorName} · ${hardware.bulbBrightness}%`
                      : "Off"}{" "}
                    · {settings.bulbIp}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleBulb}
                className="px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer"
                style={{
                  background: hardware.bulbOn ? "var(--accent-soft)" : "var(--surface-subtle)",
                  color: hardware.bulbOn ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                {hardware.bulbOn ? "On" : "Off"}
              </button>
            </div>

            <div className="space-y-1.5">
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

            <div className="grid grid-cols-8 gap-2 pt-1">
              {BULB_COLOR_PRESETS.map((preset) => {
                const active =
                  hardware.bulbColor.toLowerCase() === preset.hex.toLowerCase() && hardware.bulbOn;
                return (
                  <button
                    key={preset.name}
                    type="button"
                    title={preset.name}
                    aria-label={`Set bulb to ${preset.name}`}
                    onClick={() => onBulbColor(preset.hex, preset.name)}
                    className={`h-8 rounded-full transition-transform cursor-pointer hover:scale-105 ${
                      active ? "ring-2 ring-offset-2 ring-offset-[var(--surface)] ring-[var(--accent)] scale-105" : "border border-black/10 dark:border-white/15"
                    }`}
                    style={{ backgroundColor: preset.hex }}
                  />
                );
              })}
            </div>
          </div>

          {/* CarlasLaptop System Tile */}
          <div className="apple-card rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  {settings.laptopName}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  i7-1255U · 16 GB RAM · {settings.defaultBrowser}
                </p>
              </div>
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={hardware.muted ? "Unmute" : "Mute"}
                className="p-2 rounded-full bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
              >
                {hardware.muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Volume</span>
                <span className="font-mono-num text-[var(--text-primary)]">
                  {hardware.muted ? "Muted" : `${hardware.volume}%`}
                </span>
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
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={onLockLaptop}
                className="flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] text-xs font-medium text-[var(--text-primary)] transition cursor-pointer"
              >
                <Lock className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>Lock</span>
              </button>
              <button
                type="button"
                onClick={onOpenBrowserTab}
                className="flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] text-xs font-medium text-[var(--text-primary)] transition cursor-pointer capitalize"
              >
                <Monitor className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>{settings.defaultBrowser}</span>
              </button>
              <button
                type="button"
                onClick={onScreenshot}
                className="flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] text-xs font-medium text-[var(--text-primary)] transition cursor-pointer"
              >
                <Camera className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>Capture</span>
              </button>
              {shutdownCountdown !== null ? (
                <button
                  type="button"
                  onClick={onCancelShutdown}
                  className="flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-xs font-semibold text-rose-500 transition cursor-pointer"
                >
                  <Power className="w-4 h-4" />
                  <span>Abort {shutdownCountdown}s</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onShutdown}
                  className="flex flex-col items-center gap-1.5 py-2.5 px-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-rose-500/15 text-xs font-medium text-rose-500 transition cursor-pointer"
                >
                  <Power className="w-4 h-4" />
                  <span>Shutdown</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Live Screenshot Preview (if captured via bridge) */}
        {hardware.lastScreenshotUrl && (
          <div className="apple-card rounded-2xl p-4 space-y-2">
            <p className="text-xs font-medium text-[var(--text-secondary)]">Latest Screen Capture</p>
            <img
              src={hardware.lastScreenshotUrl}
              alt="Latest laptop screenshot"
              className="w-full rounded-xl border border-[var(--border)] max-h-[360px] object-contain bg-black/20"
            />
          </div>
        )}

        {/* Extra Devices */}
        <section className="apple-card rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Additional Devices</h2>
          <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Device name"
              className="sm:col-span-5 px-3.5 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as SmartDeviceCustom["kind"])}
              className="sm:col-span-2 px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="plug">Plug</option>
              <option value="bulb">Bulb</option>
              <option value="strip">Strip</option>
              <option value="fan">Fan</option>
            </select>
            <input
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              placeholder="192.168.1.XX"
              className="sm:col-span-3 px-3.5 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-sm font-mono-num text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold text-white transition hover:brightness-110 cursor-pointer"
              style={{ background: "var(--accent)" }}
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          </form>

          {hardware.customDevices.length > 0 && (
            <div className="divide-y divide-[var(--border)]">
              {hardware.customDevices.map((dev) => (
                <div key={dev.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-[var(--text-primary)]">{dev.name}</p>
                    <p className="text-xs text-[var(--text-secondary)] font-mono-num">
                      {dev.kind} · {dev.ip}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleCustomDevice(dev.id)}
                      className="px-3 py-1 rounded-full text-xs font-semibold cursor-pointer"
                      style={{
                        background: dev.on ? "var(--accent-soft)" : "var(--surface-subtle)",
                        color: dev.on ? "var(--accent)" : "var(--text-secondary)",
                      }}
                    >
                      {dev.on ? "On" : "Off"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCustomDevice(dev.id)}
                      aria-label={`Remove ${dev.name}`}
                      className="p-1.5 text-[var(--text-tertiary)] hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
