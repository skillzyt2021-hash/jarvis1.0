import { useEffect, useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import type { CustomColorway, FollowUpMode, JarvisSettings, OrbStyle, ReasoningMode, VoiceEngine } from "../types";
import { COLORWAY_PRESETS, DEFAULT_SETTINGS, EDGE_TTS_VOICES } from "../lib/defaults";
import { getContrastingTextColor } from "../lib/theme";

declare global {
  interface Window {
    jarvisDesktop?: {
      isDesktop: boolean;
      getUpdateInfo: () => Promise<{
        repoUrl: string;
        webDir: string;
        lastUpdatedAt: number | null;
        usingLiveUpdate: boolean;
      }>;
      updateFromGitHub: (repoUrl?: string) => Promise<{
        ok: boolean;
        error?: string;
        updatedAt?: number;
        repoUrl?: string;
      }>;
      restartBridge: () => Promise<{ ok: boolean }>;
      launchScreensaver?: () => Promise<{ ok: boolean; count: number }>;
      exitScreensaver?: () => Promise<{ ok: boolean }>;
      getDisplays?: () => Promise<Array<{ id: number; width: number; height: number; primary: boolean }>>;
    };
  }
}

interface SettingsViewProps {
  settings: JarvisSettings;
  bridgeConnected: boolean;
  browserVoices: SpeechSynthesisVoice[];
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onSyncBridgeSettings: (patch: Partial<JarvisSettings>) => void;
  onResetAll: () => void;
  onTestVoice: () => void;
}

const ORB_STYLES: Array<{ id: OrbStyle; label: string }> = [
  { id: "reactor", label: "Reactor" },
  { id: "liquid", label: "Liquid" },
  { id: "halo", label: "Halo" },
];

const COLOR_SLOTS: Array<{ key: keyof CustomColorway; label: string }> = [
  { key: "bg", label: "Canvas" },
  { key: "primary", label: "Primary Orb" },
  { key: "secondary", label: "Secondary Glow" },
  { key: "text", label: "Text" },
];

const NEURAL_VOICES = [
  { id: "Charon", label: "Charon (Calm Baritone)" },
  { id: "Fenrir", label: "Fenrir (Deep Resonant)" },
  { id: "Puck", label: "Puck (Crisp & Brisk)" },
  { id: "Kore", label: "Kore (Clear Neutral)" },
  { id: "Zephyr", label: "Zephyr (Warm Smooth)" },
];

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0"
      style={{
        background: checked ? "var(--accent)" : "var(--surface-hover)",
      }}
    >
      <span
        className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200"
        style={{ transform: checked ? "translateX(20px)" : "translateX(0)" }}
      />
    </button>
  );
}

export function SettingsView({
  settings,
  bridgeConnected,
  browserVoices,
  onUpdateSettings,
  onSyncBridgeSettings,
  onResetAll,
  onTestVoice,
}: SettingsViewProps) {
  const isDesktop = typeof window !== "undefined" && Boolean(window.jarvisDesktop?.isDesktop);
  const [repoUrl, setRepoUrl] = useState("");
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    if (!isDesktop || !window.jarvisDesktop) return;
    void window.jarvisDesktop.getUpdateInfo().then((info) => {
      if (info.repoUrl) setRepoUrl(info.repoUrl);
      if (info.lastUpdatedAt) setLastUpdatedAt(info.lastUpdatedAt);
    });
  }, [isDesktop]);

  const handleGitHubUpdate = async () => {
    if (!window.jarvisDesktop || updating) return;
    setUpdating(true);
    setUpdateMsg({ text: "Downloading latest version and rebuilding UI..." });
    const res = await window.jarvisDesktop.updateFromGitHub(repoUrl.trim());
    setUpdating(false);
    if (res.ok) {
      if (res.updatedAt) setLastUpdatedAt(res.updatedAt);
      setUpdateMsg({ text: "Updated! Reloading app..." });
    } else {
      setUpdateMsg({ text: res.error || "Update failed.", error: true });
    }
  };

  const handleRestartBridge = async () => {
    if (!window.jarvisDesktop) return;
    await window.jarvisDesktop.restartBridge();
    setUpdateMsg({ text: "Voice bridge restarted." });
  };

  const update = (patch: Partial<JarvisSettings>, syncBridge = false) => {
    onUpdateSettings(patch);
    if (syncBridge && bridgeConnected) onSyncBridgeSettings(patch);
  };

  return (
    <div className="h-full overflow-y-auto apple-scroll px-5 sm:px-8 py-6">
      <div className="max-w-3xl mx-auto space-y-6 animate-apple-in">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
              Settings
            </h1>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              {bridgeConnected
                ? "Voice and listening changes sync directly to jarvis.py."
                : "Customize appearance, voice, and your jarvis.py preferences."}
            </p>
          </div>
          <button
            type="button"
            onClick={onResetAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--surface-subtle)] hover:bg-rose-500/15 text-xs font-medium text-rose-500 transition cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>

        {/* Orb & Custom Colorway Studio */}
        {(() => {
          const colors = settings.customColors || DEFAULT_SETTINGS.customColors;
          const accentFg = getContrastingTextColor(colors.primary);
          const setColor = (key: keyof CustomColorway, value: string) => {
            update({
              colorwayId: "custom",
              customColors: { ...colors, [key]: value },
            });
          };
          return (
            <section className="apple-card rounded-2xl divide-y divide-[var(--border)] overflow-hidden">
              <div className="p-4 sm:px-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-[var(--text-primary)]">Colorway</p>
                    <p className="text-xs text-[var(--text-secondary)]">Pick a signature palette or customize every hex below.</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {COLORWAY_PRESETS.map((preset) => {
                    const active = settings.colorwayId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          update({
                            colorwayId: preset.id,
                            appearance: preset.appearance,
                            customColors: { ...preset.colors },
                          })
                        }
                        className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                            : "border-[var(--border)] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <span
                          className="w-5 h-5 rounded-full shrink-0 border border-white/15"
                          style={{
                            background: `linear-gradient(135deg, ${preset.colors.primary}, ${preset.colors.secondary})`,
                          }}
                        />
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {preset.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 sm:px-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
                {COLOR_SLOTS.map(({ key, label }) => (
                  <label key={key} className="block space-y-1.5">
                    <span className="text-[11px] text-[var(--text-secondary)] block">{label}</span>
                    <div className="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)]">
                      <input
                        type="color"
                        value={/^#[0-9a-f]{6}$/i.test(colors[key]) ? colors[key] : "#f5a524"}
                        onChange={(e) => setColor(key, e.target.value)}
                        className="w-6 h-6 rounded-md border-0 bg-transparent p-0 cursor-pointer shrink-0"
                        aria-label={`${label} color picker`}
                      />
                      <input
                        value={colors[key]}
                        onChange={(e) => setColor(key, e.target.value)}
                        className="w-full min-w-0 bg-transparent text-xs font-mono-num text-[var(--text-primary)] focus:outline-none"
                      />
                    </div>
                  </label>
                ))}
              </div>

              <div className="p-4 sm:px-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">Home Layout</p>
                  <p className="text-xs text-[var(--text-secondary)]">Choose the clean animated Focus screen or the full glass Command Deck.</p>
                </div>
                <div className="inline-flex p-1 rounded-xl bg-[var(--surface-subtle)]">
                  {(
                    [
                      { id: "focus", label: "Focus Orb" },
                      { id: "deck", label: "Command Deck" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => update({ homeLayout: opt.id })}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                        (settings.homeLayout || "focus") === opt.id
                          ? "bg-[var(--surface)] text-[var(--text-primary)] shadow-sm"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 sm:px-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">Orb Style</p>
                  <p className="text-xs text-[var(--text-secondary)]">Switch between orbital fusion reactor, liquid-glass sphere, or minimal halo.</p>
                </div>
                <div className="inline-flex p-1 rounded-xl bg-[var(--surface-subtle)]">
                  {ORB_STYLES.map((st) => {
                    const current =
                      settings.orbStyle === "classic"
                        ? "reactor"
                        : settings.orbStyle === "glass"
                        ? "liquid"
                        : settings.orbStyle || "reactor";
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => update({ orbStyle: st.id })}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                          current === st.id
                            ? "bg-[var(--surface)] text-[var(--text-primary)] shadow-sm"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">Auto-hide bars on Focus</p>
                  <p className="text-xs text-[var(--text-secondary)]">Fade away top & bottom bars until you hover near the edges or press /.</p>
                </div>
                <Switch
                  checked={settings.autoHideChrome ?? false}
                  onChange={(v) => update({ autoHideChrome: v })}
                  label="Auto-hide bars on Focus"
                />
              </div>

              <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-[var(--text-primary)]">Web Voice Engine</p>
                  <p className="text-xs text-[var(--text-secondary)]">Used when speaking replies inside this window.</p>
                </div>
                <button
                  type="button"
                  onClick={onTestVoice}
                  className="px-3.5 py-1.5 rounded-full text-xs font-semibold transition hover:brightness-110 cursor-pointer shrink-0"
                  style={{ background: "var(--accent)", color: accentFg }}
                >
                  Test Voice
                </button>
              </div>
            </section>
          );
        })()}

        {/* Voice & Speech */}
        <section className="apple-card rounded-2xl divide-y divide-[var(--border)] overflow-hidden">

          <div className="p-4 sm:px-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1.5">Engine</span>
              <select
                value={settings.voiceEngine}
                onChange={(e) => update({ voiceEngine: e.target.value as VoiceEngine })}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="piper">Installed Piper Voice (en_GB-jarvis-high.onnx)</option>
                <option value="neural">Gemini Neural Voice (cloud fallback)</option>
                <option value="browser">Browser Speech (Instant offline)</option>
              </select>
            </label>

            {settings.voiceEngine === "piper" ? (
              <div className="flex flex-col justify-end">
                <span className="text-xs text-[var(--text-secondary)] block mb-1.5">Profile</span>
                <div className="px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] font-mono-num">
                  {bridgeConnected
                    ? "en_GB-jarvis-high.onnx · Ready on Bridge"
                    : "Start Bridge to play installed Piper voice"}
                </div>
              </div>
            ) : settings.voiceEngine === "neural" ? (
              <label className="block">
                <span className="text-xs text-[var(--text-secondary)] block mb-1.5">Neural Voice</span>
                <select
                  value={settings.neuralVoice}
                  onChange={(e) => update({ neuralVoice: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                >
                  {NEURAL_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block">
                <span className="text-xs text-[var(--text-secondary)] block mb-1.5">System Voice</span>
                <select
                  value={settings.browserVoiceName}
                  onChange={(e) => update({ browserVoiceName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                >
                  <option value="">Auto (Prefer British / Irish)</option>
                  {browserVoices.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="p-4 sm:px-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm text-[var(--text-primary)]">Reasoning Depth</p>
              <p className="text-xs text-[var(--text-secondary)]">
                Free flagship reasoning: Groq GPT-OSS 120B on Bridge & Gemini Helium thinking on web.
              </p>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-[var(--surface-subtle)]">
              {(
                [
                  { id: "fast", label: "Fast" },
                  { id: "balanced", label: "Balanced" },
                  { id: "deep", label: "Deep" },
                ] as Array<{ id: ReasoningMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update({ reasoningMode: opt.id }, true)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                    (settings.reasoningMode || "balanced") === opt.id
                      ? "bg-[var(--surface)] text-[var(--text-primary)] shadow-sm"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
            <span className="text-sm text-[var(--text-primary)]">Speak replies automatically</span>
            <Switch
              checked={settings.autoSpeak}
              onChange={(v) => update({ autoSpeak: v })}
              label="Auto speak replies"
            />
          </div>

          <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
            <span className="text-sm text-[var(--text-primary)]">Subtle interface sounds</span>
            <Switch
              checked={settings.sfxEnabled}
              onChange={(v) => update({ sfxEnabled: v })}
              label="Interface sounds"
            />
          </div>
        </section>

        {/* Live jarvis.py & screen.py Knobs */}
        <section className="apple-card rounded-2xl divide-y divide-[var(--border)] overflow-hidden">
          <div className="p-4 sm:px-5">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              jarvis.py & screen.py Settings
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Matches the exact constants at the top of your working scripts.
            </p>
          </div>

          <div className="p-4 sm:px-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1.5">Backup Edge TTS Voice</span>
              <select
                value={settings.edgeVoice}
                onChange={(e) => update({ edgeVoice: e.target.value }, true)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                {EDGE_TTS_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1.5">Offline Whisper Model</span>
              <select
                value={settings.whisperModel}
                onChange={(e) => update({ whisperModel: e.target.value as "base.en" | "small.en" }, true)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="base.en">base.en (Faster on CPU)</option>
                <option value="small.en">small.en (More accurate accent hearing)</option>
              </select>
            </label>

            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1.5">Follow-Up Listening</span>
              <select
                value={settings.followUpMode}
                onChange={(e) => update({ followUpMode: e.target.value as FollowUpMode }, true)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="questions">Only when Jarvis asks a question</option>
                <option value="always">Always briefly listen</option>
                <option value="never">Never ({(settings.wakePhrase || "Hey Jarvis").split(",")[0].trim() || "Hey Jarvis"} or click only)</option>
              </select>
            </label>

            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1.5">Wake Reply Phrase</span>
              <input
                value={settings.wakeReply}
                onChange={(e) => update({ wakeReply: e.target.value }, true)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>

            <div className="sm:col-span-2 space-y-2">
              <label className="block">
                <span className="text-xs text-[var(--text-secondary)] block mb-1.5">
                  Custom Wake Word (comma-separated for aliases)
                </span>
                <input
                  value={settings.wakePhrase ?? "Hey Jarvis"}
                  onChange={(e) => update({ wakePhrase: e.target.value }, true)}
                  placeholder="Hey Jarvis"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {["Hey Jarvis", "Friday", "Computer", "Atlas", "Hey Stark, Stark"].map((preset) => {
                  const active = (settings.wakePhrase || "Hey Jarvis").trim().toLowerCase() === preset.toLowerCase();
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => update({ wakePhrase: preset }, true)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                          : "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-[var(--text-tertiary)]">
                “Hey Jarvis” uses instant openWakeWord. Any custom phrase works live via local Whisper phrase detection (supports one-breath commands like “Friday, turn off the bulb”).
              </p>
            </div>
          </div>

          <div className="p-4 sm:px-5 space-y-4">
            <div>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] mb-1.5">
                <span>WAKE_SENSITIVITY (lower wakes easier)</span>
                <span className="font-mono-num text-[var(--text-primary)]">{settings.wakeSensitivity.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.2}
                max={0.8}
                step={0.05}
                value={settings.wakeSensitivity}
                onChange={(e) => update({ wakeSensitivity: Number(e.target.value) }, true)}
                className="apple-slider"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] mb-1.5">
                <span>PAUSE (quiet seconds before stop listening)</span>
                <span className="font-mono-num text-[var(--text-primary)]">{settings.pauseSeconds.toFixed(1)}s</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={1.5}
                step={0.1}
                value={settings.pauseSeconds}
                onChange={(e) => update({ pauseSeconds: Number(e.target.value) }, true)}
                className="apple-slider"
              />
            </div>
          </div>

          <div className="p-4 sm:px-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm text-[var(--text-primary)]">ASK_FIRST confirmation boxes</p>
              <p className="text-xs text-[var(--text-secondary)]">Prompt before risky clicks in screen.py (buy, send, delete).</p>
            </div>
            <Switch
              checked={settings.askFirst}
              onChange={(v) => update({ askFirst: v }, true)}
              label="ASK_FIRST confirmation boxes"
            />
          </div>
        </section>

        {/* System & Network */}
        <section className="apple-card rounded-2xl p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">System & Network</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1">Tapo Plug IP</span>
              <input
                value={settings.plugIp}
                onChange={(e) => update({ plugIp: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs font-mono-num text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1">Tapo Bulb IP</span>
              <input
                value={settings.bulbIp}
                onChange={(e) => update({ bulbIp: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs font-mono-num text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1">Clock Format</span>
              <select
                value={settings.timeFormat}
                onChange={(e) => update({ timeFormat: e.target.value as "12h" | "24h" })}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="12h">12-hour (7:25 PM)</option>
                <option value="24h">24-hour (19:25)</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1">Laptop Name</span>
              <input
                value={settings.laptopName}
                onChange={(e) => update({ laptopName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1">Default Browser</span>
              <input
                value={settings.defaultBrowser}
                onChange={(e) => update({ defaultBrowser: e.target.value }, true)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="block">
              <span className="text-xs text-[var(--text-secondary)] block mb-1">City</span>
              <input
                value={settings.city}
                onChange={(e) => update({ city: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
            </label>
          </div>
        </section>

        {/* Desktop App In-Place GitHub Updater (shown only inside Electron app) */}
        {isDesktop && (
          <section className="apple-card rounded-2xl p-4 sm:px-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Desktop App Updates</h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Pull the latest version from GitHub and reload without rebuilding the installer.
                </p>
              </div>
              {lastUpdatedAt && (
                <span className="text-[11px] font-mono-num text-[var(--text-secondary)]">
                  Updated {new Date(lastUpdatedAt).toLocaleString()}
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/your-name/J.A.R.V.I.S"
                className="flex-1 px-3 py-2 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-xs font-mono-num text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={updating}
                onClick={() => void handleGitHubUpdate()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition hover:brightness-110 disabled:opacity-60 cursor-pointer shrink-0"
                style={{
                  background: "var(--accent)",
                  color: getContrastingTextColor((settings.customColors || DEFAULT_SETTINGS.customColors).primary),
                }}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${updating ? "animate-spin" : ""}`} />
                <span>{updating ? "Updating..." : "Update from GitHub"}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRestartBridge()}
                className="px-3.5 py-2 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] text-xs font-medium text-[var(--text-primary)] transition cursor-pointer shrink-0"
              >
                Restart Bridge
              </button>
            </div>

            {updateMsg && (
              <p className={`text-xs ${updateMsg.error ? "text-rose-500" : "text-[var(--text-secondary)]"}`}>
                {updateMsg.text}
              </p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
