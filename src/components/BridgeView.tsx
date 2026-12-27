import { useState } from "react";
import { Check, Download, Radar, RefreshCw } from "lucide-react";
import type { BridgeStatus, JarvisSettings } from "../types";
import { DEFAULT_SETTINGS, WORKING_JARVIS_FILES } from "../lib/defaults";
import { getContrastingTextColor } from "../lib/theme";
import {
  downloadTextFile,
  generateJarvisUiBridgePy,
  generateLaunchAppBat,
} from "../lib/bridgeScripts";

interface BridgeViewProps {
  settings: JarvisSettings;
  bridge: BridgeStatus;
  scanningTapo: boolean;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onTestBridge: () => Promise<void>;
  onRediscoverTapo: () => Promise<void>;
}

export function BridgeView({
  settings,
  bridge,
  scanningTapo,
  onUpdateSettings,
  onTestBridge,
  onRediscoverTapo,
}: BridgeViewProps) {
  const [testing, setTesting] = useState(false);
  const accentFg = getContrastingTextColor((settings.customColors || DEFAULT_SETTINGS.customColors).primary);

  const appUrl = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";

  const handleTest = async () => {
    setTesting(true);
    try {
      await onTestBridge();
    } finally {
      setTesting(false);
    }
  };

  const activePlugIp = bridge.plugIp || settings.plugIp;
  const activeBulbIp = bridge.bulbIp || settings.bulbIp;

  const modules = [
    { label: "Piper Voice (en_GB-jarvis-high.onnx)", active: bridge.piperReady },
    {
      label: bridge.brainModel
        ? `Reasoning Brain (${bridge.brainModel.replace(/^groq:|^gemini:/, "")})`
        : "Groq Free Reasoning Brain",
      active: bridge.groqConfigured,
    },
    { label: "Gemini Backup Brain", active: bridge.geminiConfigured },
    { label: "Spotify Premium", active: bridge.spotifyConfigured },
    { label: "Telegram Phone Bot", active: bridge.telegramConfigured },
    { label: `Tapo Plug (${activePlugIp})`, active: bridge.plugConnected },
    { label: `Tapo Bulb (${activeBulbIp})`, active: bridge.bulbConnected },
  ];

  return (
    <div className="h-full overflow-y-auto apple-scroll px-5 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6 animate-apple-in">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--text-primary)]">
              Local Bridge
            </h1>
            <p className="text-sm text-[var(--text-secondary)] mt-1">
              Wraps your working <span className="font-mono-num">jarvis.py</span>, <span className="font-mono-num">screen.py</span>, and <span className="font-mono-num">phone.py</span> inside this desktop window.
            </p>
          </div>
          <span
            className="text-xs font-medium"
            style={{
              color: bridge.connected ? "#30d158" : "var(--text-secondary)",
            }}
          >
            {bridge.connected ? "Connected" : "Offline"}
          </span>
        </div>

        {/* Tapo Self-Healing Auto-Discovery */}
        <section className="apple-card rounded-2xl p-4 sm:px-5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Tapo Auto-Discovery
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
              The updated <span className="font-mono-num">jarvis_ui_bridge.py</span> automatically finds your plug and bulb if your router changes their IPs and saves them back to <span className="font-mono-num">config.json</span>.
            </p>
          </div>
          <button
            type="button"
            disabled={scanningTapo || !bridge.connected}
            onClick={() => void onRediscoverTapo()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition hover:brightness-110 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            style={{ background: "var(--accent)", color: accentFg }}
          >
            <Radar className={`w-3.5 h-3.5 ${scanningTapo ? "animate-spin" : ""}`} />
            <span>{scanningTapo ? "Scanning…" : "Scan Tapo Network"}</span>
          </button>
        </section>

        {/* Connection Endpoint */}
        <section className="apple-card rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Bridge Connection</h2>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              value={settings.bridgeUrl}
              onChange={(e) => onUpdateSettings({ bridgeUrl: e.target.value })}
              placeholder="http://127.0.0.1:8765"
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[var(--surface-subtle)] border border-[var(--border)] text-sm font-mono-num text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              disabled={testing}
              onClick={handleTest}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition hover:brightness-110 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              style={{ background: "var(--accent)", color: accentFg }}
            >
              <RefreshCw className={`w-4 h-4 ${testing ? "animate-spin" : ""}`} />
              <span>{testing ? "Checking..." : "Connect"}</span>
            </button>
          </div>
          {bridge.message && (
            <p className="text-xs text-[var(--text-secondary)] font-mono-num">{bridge.message}</p>
          )}

          {bridge.connected && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-3 border-t border-[var(--border)]">
              {modules.map((m) => (
                <div
                  key={m.label}
                  className="flex items-center gap-2 text-xs text-[var(--text-secondary)] py-1"
                >
                  <Check
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: m.active ? "#30d158" : "var(--text-tertiary)" }}
                  />
                  <span className={m.active ? "text-[var(--text-primary)]" : ""}>{m.label}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Downloads */}
        <section className="apple-card rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Run as a Native App on {settings.laptopName}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
              Put both files into your existing <span className="font-mono-num">Downloads\Jarvis</span> folder next to <span className="font-mono-num">jarvis.py</span> and double-click <span className="font-mono-num">launch_app.bat</span>. It starts the bridge in the background and opens this interface in a frameless Vivaldi app window.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  "jarvis_ui_bridge.py",
                  generateJarvisUiBridgePy(settings),
                  "text/x-python"
                )
              }
              className="p-4 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-left transition cursor-pointer group"
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-sm font-semibold font-mono-num text-[var(--text-primary)]">
                  jarvis_ui_bridge.py
                </span>
                <Download className="w-4 h-4 text-[var(--accent)]" />
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Connects this UI directly to your existing <span className="font-mono-num">jarvis.py</span>, Tapo devices, Spotify, Vivaldi, and <span className="font-mono-num">screen.py</span>.
              </p>
            </button>

            <button
              type="button"
              onClick={() => downloadTextFile("launch_app.bat", generateLaunchAppBat(appUrl))}
              className="p-4 rounded-xl bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-left transition cursor-pointer group"
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-sm font-semibold font-mono-num text-[var(--text-primary)]">
                  launch_app.bat
                </span>
                <Download className="w-4 h-4 text-[var(--accent)]" />
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Starts the bridge using your existing venv and opens this app in a clean Vivaldi desktop window.
              </p>
            </button>
          </div>
        </section>

        {/* Live Bridge Console Stream */}
        {bridge.connected && bridge.recentLogs && bridge.recentLogs.length > 0 && (
          <section className="apple-card rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Live Bridge Log</h2>
            <div className="rounded-xl bg-black/40 p-3.5 max-h-56 overflow-y-auto apple-scroll font-mono-num text-xs text-slate-200 space-y-1">
              {bridge.recentLogs.map((line, i) => (
                <div key={i} className="leading-relaxed">
                  {line}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Attached Working Files Inventory */}
        <section className="apple-card rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Your Working Jarvis Folder
          </h2>
          <div className="divide-y divide-[var(--border)]">
            {WORKING_JARVIS_FILES.map((file) => (
              <div
                key={file.name}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
              >
                <span className="text-xs font-mono-num font-medium text-[var(--text-primary)]">
                  {file.name}
                </span>
                <span className="text-xs text-[var(--text-secondary)]">{file.role}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
