import { useEffect, useRef, useState } from "react";
import { Lightbulb, Mic, Monitor, Pause, Play, PlugZap, Radio, Volume2, VolumeX, X } from "lucide-react";
import type {
  BridgeStatus,
  CustomColorway,
  HardwareState,
  JarvisSettings,
  OrbMode,
} from "../types";
import { hexToRgb, isDarkHex } from "../lib/theme";

interface ScreensaverOverlayProps {
  role: "primary" | "secondary";
  mode: OrbMode;
  colors: CustomColorway;
  settings: JarvisSettings;
  hardware: HardwareState;
  bridge: BridgeStatus;
  activeReply: string;
  interimText: string;
  audioLevelRef: React.MutableRefObject<number>;
  freqDataRef: React.MutableRefObject<Uint8Array | null>;
  onSwitchRole: () => void;
  onExit: () => void;
  onOrbClick: () => void;
  onToggleWake: () => void;
  onToggleAutoSpeak: () => void;
  onOpenSecondDisplay?: () => void;
}

interface Node3D {
  x: number;
  y: number;
  z: number;
  phase: number;
}

function rgba(rgb: [number, number, number], alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

// Golden-spiral Fibonacci sphere points for a true film-style J.A.R.V.I.S. holographic lattice
function createSphereNodes(count: number): Node3D[] {
  const nodes: Node3D[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    nodes.push({
      x: Math.cos(theta) * radius,
      y,
      z: Math.sin(theta) * radius,
      phase: i * 0.37,
    });
  }
  return nodes;
}

export function ScreensaverOverlay({
  role,
  mode,
  colors,
  settings,
  hardware,
  bridge,
  activeReply,
  interimText,
  audioLevelRef,
  freqDataRef,
  onSwitchRole,
  onExit,
  onOrbClick,
  onToggleWake,
  onToggleAutoSpeak,
  onOpenSecondDisplay,
}: ScreensaverOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef({ tx: 0, ty: 0, x: 0, y: 0 });
  const [controlsVisible, setControlsVisible] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const hideTimerRef = useRef<number | null>(null);
  const stateRef = useRef({ mode, colors, role });

  useEffect(() => {
    stateRef.current = { mode, colors, role };
  }, [mode, colors, role]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Auto-hide controls after 3.5s of idle mouse movement
  useEffect(() => {
    const scheduleHide = () => {
      setControlsVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => setControlsVisible(false), 3500);
    };
    scheduleHide();
    const onMove = (e: MouseEvent) => {
      const nx = (e.clientX / (window.innerWidth || 1) - 0.5) * 2;
      const ny = (e.clientY / (window.innerHeight || 1) - 0.5) * 2;
      pointerRef.current.tx = Math.max(-1, Math.min(1, nx));
      pointerRef.current.ty = Math.max(-1, Math.min(1, ny));
      scheduleHide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onExit();
      else scheduleHide();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("keydown", onKey);
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("keydown", onKey);
    };
  }, [onExit]);

  // Cinematic 60fps Canvas engine for both Primary (3D Holographic Core) & Secondary (Auxiliary Horizon)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const nodesOuter = createSphereNodes(88);
    const nodesInner = createSphereNodes(36);

    // Precompute neighbor pairs once for silky 60fps neural filament rendering
    const edges: Array<[number, number]> = [];
    for (let i = 0; i < nodesOuter.length; i++) {
      for (let j = i + 1; j < nodesOuter.length; j++) {
        const dx = nodesOuter[i].x - nodesOuter[j].x;
        const dy = nodesOuter[i].y - nodesOuter[j].y;
        const dz = nodesOuter[i].z - nodesOuter[j].z;
        if (dx * dx + dy * dy + dz * dz < 0.23) edges.push([i, j]);
      }
    }

    const starField = Array.from({ length: 64 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.6 + Math.random() * 1.4,
      speed: 0.008 + Math.random() * 0.015,
      phase: Math.random() * Math.PI * 2,
    }));

    let rafId = 0;
    let t = 0;
    let lastTs = performance.now();
    let smoothLevel = 0;

    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const draw = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      const st = stateRef.current;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dark = isDarkHex(st.colors.bg);

      const ptr = pointerRef.current;
      ptr.x += (ptr.tx - ptr.x) * Math.min(1, dt * 4);
      ptr.y += (ptr.ty - ptr.y) * Math.min(1, dt * 4);

      const speed =
        st.mode === "thinking"
          ? 1.95
          : st.mode === "speaking"
          ? 1.75
          : st.mode === "listening"
          ? 1.55
          : st.mode === "alert"
          ? 2.4
          : 0.65;

      if (!reduceMotion) t += dt * speed;

      let target = audioLevelRef.current;
      if (st.mode === "speaking") {
        target = Math.max(target, 0.35 + 0.3 * Math.abs(Math.sin(t * 4.2)) + 0.16 * Math.abs(Math.cos(t * 7.1)));
      } else if (st.mode === "thinking") {
        target = 0.28 + 0.12 * Math.sin(t * 3.8);
      } else if (st.mode === "alert") {
        target = 0.45 + 0.22 * Math.abs(Math.sin(t * 5.2));
      } else if (st.mode === "standby") {
        target = 0.08 + 0.03 * Math.sin(t * 1.15);
      } else if (st.mode === "listening" && freqDataRef.current) {
        let sum = 0;
        for (let i = 0; i < Math.min(32, freqDataRef.current.length); i++) sum += freqDataRef.current[i];
        target = Math.max(target, Math.min(1, sum / (32 * 110)));
      }
      smoothLevel += (target - smoothLevel) * Math.min(1, dt * 9);

      const primary: [number, number, number] =
        st.mode === "alert" ? [244, 63, 94] : hexToRgb(st.colors.primary, [245, 165, 36]);
      const secondary: [number, number, number] =
        st.mode === "alert" ? [251, 146, 60] : hexToRgb(st.colors.secondary, [255, 209, 102]);
      const bgRgb: [number, number, number] = hexToRgb(st.colors.bg, [6, 6, 5]);

      // Deep cinematic background fill
      ctx.fillStyle = dark
        ? `rgb(${Math.max(0, bgRgb[0] - 3)}, ${Math.max(0, bgRgb[1] - 3)}, ${Math.max(0, bgRgb[2] - 3)})`
        : `rgb(${bgRgb[0]}, ${bgRgb[1]}, ${bgRgb[2]})`;
      ctx.fillRect(0, 0, w, h);

      const cx = w / 2 + ptr.x * 16;
      const cy = h / 2 + ptr.y * 12;

      // Subtle atmospheric radial illumination
      const auraR = Math.max(w, h) * (0.48 + smoothLevel * 0.06);
      const aura = ctx.createRadialGradient(cx, cy, 0, cx, cy, auraR);
      aura.addColorStop(0, rgba(primary, dark ? 0.16 + smoothLevel * 0.12 : 0.12));
      aura.addColorStop(0.35, rgba(secondary, dark ? 0.06 : 0.04));
      aura.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, w, h);

      // Subtle precision polar grid lines across the background
      ctx.save();
      ctx.strokeStyle = rgba(primary, dark ? 0.045 : 0.06);
      ctx.lineWidth = 1;
      // Horizontal and vertical razor hairlines
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(w, cy);
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, h);
      ctx.stroke();

      // Faint floating ambient dust motes
      for (const s of starField) {
        const sy = (s.y - t * s.speed * 0.12 + 10) % 1;
        const alpha = (0.18 + 0.28 * Math.sin(t * 1.4 + s.phase)) * (dark ? 0.7 : 0.35);
        ctx.fillStyle = rgba(secondary, alpha);
        ctx.beginPath();
        ctx.arc(s.x * w, sy * h, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      if (st.role === "primary") {
        // ── PRIMARY (27" Monitor): Full Iron-Man Film 3D Holographic J.A.R.V.I.S. Neural Core ──
        const R = Math.min(w, h) * 0.24;

        // Wide faint outer perimeter rings
        for (const mult of [1.46, 1.72, 2.02]) {
          ctx.strokeStyle = rgba(primary, dark ? 0.1 : 0.12);
          ctx.lineWidth = mult === 1.72 ? 1 : 0.75;
          ctx.beginPath();
          ctx.arc(cx, cy, R * mult, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Precision 360° degree compass dial
        const dialR = R * 1.56;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * 0.06);
        for (let i = 0; i < 120; i++) {
          const a = (i / 120) * Math.PI * 2;
          const major = i % 10 === 0;
          const mid = i % 5 === 0;
          const len = major ? 13 : mid ? 8 : 4;
          ctx.strokeStyle = rgba(
            major ? secondary : primary,
            dark ? (major ? 0.62 : mid ? 0.36 : 0.2) : major ? 0.7 : 0.26
          );
          ctx.lineWidth = major ? 1.5 : 0.9;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * dialR, Math.sin(a) * dialR);
          ctx.lineTo(Math.cos(a) * (dialR + len), Math.sin(a) * (dialR + len));
          ctx.stroke();
        }
        ctx.restore();

        // Sweeping scanner wedge beam
        const sweepA = t * 0.75;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(sweepA);
        const sweepGrad = ctx.createLinearGradient(0, 0, R * 1.5, 0);
        sweepGrad.addColorStop(0, rgba(primary, 0.04));
        sweepGrad.addColorStop(1, rgba(secondary, dark ? 0.26 : 0.2));
        ctx.strokeStyle = sweepGrad;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(R * 1.54, 0);
        ctx.stroke();
        ctx.restore();

        // Counter-rotating caliper arc segments (iconic movie look)
        const drawArcLayer = (
          radius: number,
          rot: number,
          lw: number,
          color: [number, number, number],
          alpha: number,
          segs: Array<[number, number]>,
          dashed = false
        ) => {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(rot);
          ctx.strokeStyle = rgba(color, alpha);
          ctx.lineWidth = lw;
          ctx.lineCap = "round";
          if (dashed) ctx.setLineDash([4, 9]);
          for (const [s, e] of segs) {
            ctx.beginPath();
            ctx.arc(0, 0, radius, s, e);
            ctx.stroke();
          }
          ctx.setLineDash([]);
          ctx.restore();
        };

        drawArcLayer(
          R * 1.4,
          -t * 0.28,
          2.2,
          secondary,
          dark ? 0.72 : 0.78,
          [
            [0.12, 1.15],
            [Math.PI + 0.18, Math.PI + 1.1],
            [Math.PI * 1.55, Math.PI * 1.85],
          ]
        );
        drawArcLayer(
          R * 1.28,
          t * 0.42,
          1.2,
          primary,
          dark ? 0.48 : 0.55,
          [
            [0, Math.PI * 2],
          ],
          true
        );
        drawArcLayer(
          R * 1.18,
          -t * 0.52,
          3.2,
          primary,
          dark ? 0.85 : 0.85,
          [
            [0.2, 1.42],
            [2.05, 3.3],
            [4.2, 5.25],
          ]
        );

        // Tilted gyroscopic orbital ellipses with bright traveling nodes
        for (let i = 0; i < 3; i++) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate((i * Math.PI) / 3 + t * (i % 2 === 0 ? 0.12 : -0.1));
          ctx.strokeStyle = rgba(i === 1 ? secondary : primary, dark ? 0.22 + smoothLevel * 0.18 : 0.28);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(0, 0, R * 1.82, R * 0.52, 0, 0, Math.PI * 2);
          ctx.stroke();

          const na = t * (0.95 + i * 0.28) * (i % 2 === 0 ? 1 : -1);
          const nx = Math.cos(na) * R * 1.82;
          const ny = Math.sin(na) * R * 0.52;
          ctx.fillStyle = rgba([255, 255, 255], 0.92);
          ctx.beginPath();
          ctx.arc(nx, ny, 2.3 + smoothLevel * 1.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Radial audio-reactive harmonic bars
        const barCount = 96;
        const barInner = R * (1.03 + smoothLevel * 0.04);
        for (let i = 0; i < barCount; i++) {
          const a = (i / barCount) * Math.PI * 2 + t * 0.08;
          let amp = 0.08 + 0.06 * Math.sin(t * 2 + i * 0.35);
          if (st.mode === "listening" && freqDataRef.current) {
            const idx = Math.floor((i / barCount) * Math.min(48, freqDataRef.current.length));
            amp = Math.max(amp, (freqDataRef.current[idx] / 255) * 0.95);
          } else if (st.mode === "speaking") {
            amp = 0.18 + 0.65 * Math.abs(Math.sin(t * 5.2 + i * 0.48)) * smoothLevel;
          } else if (st.mode === "thinking") {
            amp = 0.15 + 0.45 * Math.max(0, Math.sin(t * 4.5 - i * 0.26));
          }
          const len = R * (0.03 + amp * 0.13);
          ctx.strokeStyle = rgba(
            i % 2 === 0 ? primary : secondary,
            dark ? 0.28 + amp * 0.6 : 0.34 + amp * 0.55
          );
          ctx.lineWidth = i % 4 === 0 ? 2 : 1;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * barInner, cy + Math.sin(a) * barInner);
          ctx.lineTo(cx + Math.cos(a) * (barInner + len), cy + Math.sin(a) * (barInner + len));
          ctx.stroke();
        }

        // ── 3D Rotating Fibonacci Neural Core (the iconic movie matrix) ──
        const ry = t * 0.36 + ptr.x * 0.55;
        const rx = Math.sin(t * 0.24) * 0.28 + ptr.y * 0.45;
        const cosY = Math.cos(ry);
        const sinY = Math.sin(ry);
        const cosX = Math.cos(rx);
        const sinX = Math.sin(rx);
        const sphereR = R * (0.86 + smoothLevel * 0.1);

        const proj = (n: Node3D, rad: number) => {
          const x1 = n.x * cosY - n.z * sinY;
          const z1 = n.z * cosY + n.x * sinY;
          const y2 = n.y * cosX - z1 * sinX;
          const z2 = z1 * cosX + n.y * sinX;
          const persp = 2.6 / (2.6 - z2 * 0.65);
          return {
            sx: cx + x1 * rad * persp,
            sy: cy + y2 * rad * persp,
            z: z2,
            persp,
          };
        };

        // Inner fiery ambient plasma core
        const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, sphereR * 0.92);
        coreGrad.addColorStop(0, rgba([255, 255, 255], dark ? 0.55 + smoothLevel * 0.28 : 0.42));
        coreGrad.addColorStop(0.24, rgba(secondary, dark ? 0.52 + smoothLevel * 0.24 : 0.35));
        coreGrad.addColorStop(0.62, rgba(primary, dark ? 0.22 + smoothLevel * 0.18 : 0.16));
        coreGrad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, sphereR * 0.92, 0, Math.PI * 2);
        ctx.fill();

        const projectedOuter = nodesOuter.map((n) => {
          const pulse = 1 + 0.04 * Math.sin(t * 2.5 + n.phase) * (0.4 + smoothLevel * 2);
          return proj(n, sphereR * pulse);
        });

        // Glowing neural filaments connecting lattice neighbors
        for (const [i, j] of edges) {
          const a = projectedOuter[i];
          const b = projectedOuter[j];
          const depth = (a.z + b.z) * 0.5;
          const alpha = Math.max(0.05, Math.min(0.65, 0.22 + depth * 0.26 + smoothLevel * 0.16));
          ctx.strokeStyle = rgba(depth > 0.2 ? secondary : primary, dark ? alpha : alpha * 0.9);
          ctx.lineWidth = depth > 0.3 ? 1.15 : 0.7;
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(b.sx, b.sy);
          ctx.stroke();
        }

        // Crisp glowing lattice nodes
        for (let i = 0; i < projectedOuter.length; i++) {
          const p = projectedOuter[i];
          const bright = Math.max(0.2, Math.min(1, 0.52 + p.z * 0.42 + smoothLevel * 0.2));
          const rad = (1.1 + (p.z + 1) * 0.95) * (0.9 + smoothLevel * 0.25);
          ctx.fillStyle = rgba(p.z > 0.35 ? [255, 255, 255] : secondary, bright);
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
          ctx.fill();
        }

        // Dense inner counter-rotating micro-core
        const innerR = sphereR * (0.44 + smoothLevel * 0.08);
        for (const n of nodesInner) {
          const x1 = n.x * Math.cos(-ry * 1.6) - n.z * Math.sin(-ry * 1.6);
          const z1 = n.z * Math.cos(-ry * 1.6) + n.x * Math.sin(-ry * 1.6);
          const sx = cx + x1 * innerR;
          const sy = cy + n.y * innerR;
          ctx.fillStyle = rgba([255, 255, 255], 0.32 + (z1 + 1) * 0.28);
          ctx.beginPath();
          ctx.arc(sx, sy, 1.3 + (z1 + 1) * 0.45, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // ── SECONDARY (Laptop Monitor): Coordinated Auxiliary Horizon & Live Waveform Wing ──
        const R = Math.min(w, h) * 0.32;

        // Sweeping panoramic horizon sine ribbons reacting live
        for (let layer = 0; layer < 3; layer++) {
          ctx.beginPath();
          const amp = (14 + layer * 10) * (0.45 + smoothLevel * 2.1);
          const freq = 0.0055 + layer * 0.0018;
          const phase = t * (0.9 + layer * 0.35) * (layer % 2 === 0 ? 1 : -1);
          for (let x = 0; x <= w; x += 6) {
            const env = Math.sin((x / w) * Math.PI);
            const y =
              cy +
              Math.sin(x * freq + phase) * amp * env +
              Math.cos(x * freq * 1.8 - phase * 0.7) * (amp * 0.35) * env;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = rgba(
            layer === 0 ? secondary : primary,
            dark ? (0.42 - layer * 0.1) + smoothLevel * 0.2 : 0.45 - layer * 0.1
          );
          ctx.lineWidth = layer === 0 ? 1.8 : 1;
          ctx.stroke();
        }

        // Subtle giant framing compass circle around the clock
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-t * 0.09);
        ctx.strokeStyle = rgba(primary, dark ? 0.2 : 0.24);
        ctx.lineWidth = 1;
        for (let i = 0; i < 60; i++) {
          const a = (i / 60) * Math.PI * 2;
          const major = i % 5 === 0;
          const len = major ? 12 : 5;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * R, Math.sin(a) * R);
          ctx.lineTo(Math.cos(a) * (R + len), Math.sin(a) * (R + len));
          ctx.stroke();
        }
        ctx.restore();

        // Segmented glowing horizon arcs
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * 0.22);
        ctx.strokeStyle = rgba(secondary, dark ? 0.55 : 0.65);
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.88, -0.5, 0.9);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, R * 0.88, Math.PI - 0.5, Math.PI + 0.9);
        ctx.stroke();
        ctx.restore();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [audioLevelRef, freqDataRef]);

  const timeFormatted = now.toLocaleTimeString("en-IE", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: settings.timeFormat === "12h",
  });
  const secondsFormatted = now.toLocaleTimeString("en-IE", { second: "2-digit" }).padStart(2, "0");
  const dateFormatted = now.toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const track = hardware.spotifyQueue[hardware.spotifyIndex] ?? hardware.spotifyQueue[0];
  const progressPct = track ? Math.min(100, (hardware.spotifyProgressSec / track.durationSec) * 100) : 0;
  const wakeOn = bridge.connected ? bridge.wakeEnabled ?? true : settings.wakeWordEnabled;

  return (
    <div className="fixed inset-0 z-[100] overflow-hidden select-none bg-[var(--app-bg)] text-[var(--text-primary)]">
      {/* Live full-viewport Canvas */}
      <canvas
        ref={canvasRef}
        onClick={role === "primary" ? onOrbClick : undefined}
        className={`absolute inset-0 block w-full h-full ${role === "primary" ? "cursor-pointer" : ""}`}
      />

      {/* Film-minimal corner markings */}
      <div className="pointer-events-none fixed inset-0 flex flex-col justify-between p-6 sm:p-9 z-10">
        {/* Top Row */}
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="font-display text-sm sm:text-base font-semibold tracking-[0.28em] uppercase text-[var(--text-primary)]/90">
              J.A.R.V.I.S.
            </p>
            <p className="text-xs text-[var(--text-secondary)] mt-1 tracking-wide">
              {dateFormatted} · {settings.city}
            </p>
          </div>

          <div className="text-right">
            <p className="font-display text-2xl sm:text-3xl font-medium font-mono-num text-[var(--text-primary)]/90 leading-none">
              {timeFormatted}
              <span className="text-sm text-[var(--accent)] ml-1.5">{secondsFormatted}</span>
            </p>
            <p className="text-xs text-[var(--text-tertiary)] mt-1.5 tracking-wide">
              {role === "primary" ? "Primary Display" : "Auxiliary Display"}
            </p>
          </div>
        </div>

        {/* Center content for Secondary (Laptop) Wing */}
        {role === "secondary" && (
          <div className="my-auto grid grid-cols-1 md:grid-cols-3 items-center gap-8 max-w-6xl w-full mx-auto">
            {/* Left wing: Real Spotify Now Playing */}
            <div className="text-left space-y-2 hidden md:block">
              <p className="text-xs tracking-[0.18em] uppercase text-[var(--text-tertiary)]">
                Audio
              </p>
              <p className="font-display text-lg font-medium text-[var(--text-primary)] truncate">
                {track?.title || "Standby"}
              </p>
              <p className="text-xs text-[var(--text-secondary)] truncate">{track?.artist}</p>
              <div className="w-44 h-1 rounded-full bg-white/10 overflow-hidden mt-2">
                <div
                  className="h-full transition-all duration-300"
                  style={{ width: `${progressPct}%`, background: "var(--accent)" }}
                />
              </div>
              <p className="text-[11px] font-mono-num text-[var(--text-tertiary)] flex items-center gap-1.5 pt-0.5">
                {hardware.spotifyPlaying ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                <span>{hardware.spotifyPlaying ? "Playing" : "Paused"}</span>
              </p>
            </div>

            {/* Center: Giant Film Horizon Clock */}
            <div className="text-center">
              <p className="font-display text-6xl sm:text-7xl lg:text-8xl font-medium font-mono-num tracking-tight text-[var(--text-primary)] leading-none">
                {timeFormatted.replace(/\s?(AM|PM)$/i, "")}
              </p>
              <p className="text-xs sm:text-sm text-[var(--accent)] tracking-[0.26em] uppercase mt-3">
                {mode === "listening"
                  ? "Listening"
                  : mode === "thinking"
                  ? "Processing"
                  : mode === "speaking"
                  ? "Speaking"
                  : "Standby"}
              </p>
            </div>

            {/* Right wing: Real Room Hardware State */}
            <div className="text-right space-y-3 hidden md:block">
              <p className="text-xs tracking-[0.18em] uppercase text-[var(--text-tertiary)]">
                Environment
              </p>
              <div className="space-y-1.5 text-xs text-[var(--text-secondary)]">
                <p className="inline-flex items-center justify-end gap-2 w-full">
                  <span>
                    Bulb · {hardware.bulbOn ? `${hardware.bulbColorName} ${hardware.bulbBrightness}%` : "Off"}
                  </span>
                  <Lightbulb
                    className="w-3.5 h-3.5"
                    style={{ color: hardware.bulbOn ? hardware.bulbColor : "var(--text-tertiary)" }}
                  />
                </p>
                <p className="inline-flex items-center justify-end gap-2 w-full font-mono-num">
                  <span>
                    Plug · {hardware.plugOn ? `${hardware.plugWatts.toFixed(1)} W` : "Off"}
                  </span>
                  <PlugZap
                    className="w-3.5 h-3.5"
                    style={{ color: hardware.plugOn ? "var(--accent)" : "var(--text-tertiary)" }}
                  />
                </p>
                <p className="font-mono-num text-[var(--text-tertiary)]">
                  {settings.laptopName} · Vol {hardware.muted ? "Muted" : `${hardware.volume}%`}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Bottom Row: Whisper Status + Real Room Readout */}
        <div className="flex items-end justify-between gap-6">
          <div className="text-xs text-[var(--text-secondary)] space-y-0.5 font-mono-num">
            <p>
              {bridge.connected ? `${settings.laptopName} linked` : "Standby display"}
              <span className="mx-2 text-[var(--text-tertiary)]">·</span>
              {wakeOn ? `Wake "${(settings.wakePhrase || "Hey Jarvis").split(",")[0].trim() || "Hey Jarvis"}"` : "Wake paused"}
            </p>
            <p className="text-[var(--text-tertiary)]">
              Bulb {hardware.bulbOn ? `${hardware.bulbBrightness}%` : "off"} · Plug{" "}
              {hardware.plugOn ? "on" : "off"}
            </p>
          </div>

          <div className="max-w-md text-right">
            {(interimText || mode !== "standby") && (
              <p className="text-xs text-[var(--accent)] mb-1">
                {interimText
                  ? `“${interimText}”`
                  : mode === "listening"
                  ? "Listening…"
                  : mode === "thinking"
                  ? "Processing…"
                  : "Speaking…"}
              </p>
            )}
            <p className="font-display text-sm sm:text-base text-[var(--text-secondary)] line-clamp-1">
              {activeReply}
            </p>
          </div>
        </div>
      </div>

      {/* Auto-hiding Quiet Controls Overlay (appears on mouse move) */}
      <div
        className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 p-1.5 rounded-2xl apple-float transition-all duration-300 ${
          controlsVisible
            ? "opacity-100 translate-y-0 pointer-events-auto"
            : "opacity-0 translate-y-3 pointer-events-none"
        }`}
      >
        <button
          type="button"
          onClick={onOrbClick}
          title="Speak to Jarvis"
          className="px-3 py-2 rounded-xl text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
        >
          <Mic className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>Speak</span>
        </button>

        <button
          type="button"
          onClick={onToggleWake}
          title="Toggle wake word"
          className="px-3 py-2 rounded-xl text-xs font-medium hover:bg-[var(--surface-hover)] inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
          style={{ color: wakeOn ? "var(--accent)" : "var(--text-secondary)" }}
        >
          <Radio className="w-3.5 h-3.5" />
          <span>{wakeOn ? "Wake" : "Muted"}</span>
        </button>

        <button
          type="button"
          onClick={onToggleAutoSpeak}
          title={settings.autoSpeak ? "Mute voice" : "Unmute voice"}
          className="p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
        >
          {settings.autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onSwitchRole}
          title="Switch between Core (27-inch) and Wing (Laptop)"
          className="px-3 py-2 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
        >
          <Monitor className="w-3.5 h-3.5" />
          <span>{role === "primary" ? "Switch to Wing" : "Switch to Core"}</span>
        </button>

        {onOpenSecondDisplay && (
          <button
            type="button"
            onClick={onOpenSecondDisplay}
            title="Open second screen window for your other monitor"
            className="px-3 py-2 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition cursor-pointer whitespace-nowrap"
          >
            2nd Screen
          </button>
        )}

        <button
          type="button"
          onClick={onExit}
          title="Exit screensaver (Esc)"
          className="px-3 py-2 rounded-xl text-xs font-semibold text-rose-400 hover:bg-rose-500/15 inline-flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
        >
          <X className="w-3.5 h-3.5" />
          <span>Exit</span>
        </button>
      </div>
    </div>
  );
}
