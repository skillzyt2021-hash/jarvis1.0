import { useEffect, useRef } from "react";
import type { CustomColorway, OrbMode, OrbStyle } from "../types";
import { hexToRgb, isDarkHex } from "../lib/theme";

interface VoiceOrbProps {
  mode: OrbMode;
  colors: CustomColorway;
  orbStyle: OrbStyle;
  audioLevelRef: React.MutableRefObject<number>;
  freqDataRef: React.MutableRefObject<Uint8Array | null>;
  countdownSec?: number | null;
  onClick?: () => void;
}

function rgba(rgb: [number, number, number], alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

export function VoiceOrb({
  mode,
  colors,
  orbStyle,
  audioLevelRef,
  freqDataRef,
  countdownSec,
  onClick,
}: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    mode,
    colors,
    orbStyle,
    countdownSec: countdownSec ?? null,
  });

  useEffect(() => {
    stateRef.current = { mode, colors, orbStyle, countdownSec: countdownSec ?? null };
  }, [mode, colors, orbStyle, countdownSec]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let t = 0;
    let lastTs = performance.now();
    let smoothLevel = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const size = Math.max(220, Math.min(rect.width, rect.height, 440));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    const draw = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      const st = stateRef.current;
      const dark = isDarkHex(st.colors.bg);

      const speed =
        st.mode === "thinking"
          ? 2.1
          : st.mode === "listening"
          ? 1.7
          : st.mode === "speaking"
          ? 1.85
          : st.mode === "alert"
          ? 2.6
          : 0.65;

      if (!reduceMotion) t += dt * speed;

      let target = audioLevelRef.current;
      if (st.mode === "speaking") {
        target = Math.max(
          target,
          0.32 + 0.28 * Math.abs(Math.sin(t * 4.2)) + 0.16 * Math.abs(Math.cos(t * 7.1))
        );
      } else if (st.mode === "thinking") {
        target = 0.24 + 0.1 * Math.sin(t * 3.8);
      } else if (st.mode === "alert") {
        target = 0.45 + 0.22 * Math.abs(Math.sin(t * 5.2));
      } else if (st.mode === "standby") {
        target = 0.06 + 0.03 * Math.sin(t * 1.4);
      } else if (st.mode === "listening" && freqDataRef.current) {
        let sum = 0;
        for (let i = 0; i < Math.min(32, freqDataRef.current.length); i++) sum += freqDataRef.current[i];
        target = Math.max(target, Math.min(1, sum / (32 * 115)));
      }
      smoothLevel += (target - smoothLevel) * Math.min(1, dt * 10);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = canvas.width / dpr;
      const cx = size / 2;
      const cy = size / 2;
      const baseR = size * 0.24;

      const primary: [number, number, number] =
        st.mode === "alert" ? [244, 63, 94] : hexToRgb(st.colors.primary, [245, 165, 36]);
      const secondary: [number, number, number] =
        st.mode === "alert" ? [251, 146, 60] : hexToRgb(st.colors.secondary, [255, 209, 102]);

      ctx.clearRect(0, 0, size, size);

      // Ambient radial wash behind the orb
      const washR = size * (0.44 + smoothLevel * 0.06);
      const wash = ctx.createRadialGradient(cx, cy, baseR * 0.1, cx, cy, washR);
      wash.addColorStop(0, rgba(primary, dark ? 0.22 + smoothLevel * 0.14 : 0.18 + smoothLevel * 0.1));
      wash.addColorStop(0.5, rgba(secondary, dark ? 0.07 : 0.05));
      wash.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = wash;
      ctx.beginPath();
      ctx.arc(cx, cy, washR, 0, Math.PI * 2);
      ctx.fill();

      if (st.orbStyle === "halo") {
        // Ultra-minimalist breathing halo ring
        const ringR = baseR * (1.28 + smoothLevel * 0.22);
        const outerR = ringR * 1.18;

        ctx.strokeStyle = rgba(primary, dark ? 0.14 : 0.18);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
        ctx.stroke();

        const arcGrad = ctx.createLinearGradient(cx - ringR, cy - ringR, cx + ringR, cy + ringR);
        arcGrad.addColorStop(0, rgba(primary, 0.95));
        arcGrad.addColorStop(0.5, rgba(secondary, 0.9));
        arcGrad.addColorStop(1, rgba(primary, 0.75));
        ctx.strokeStyle = arcGrad;
        ctx.lineWidth = 2.5 + smoothLevel * 3.5;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle sweeping highlight arc
        ctx.strokeStyle = rgba([255, 255, 255], dark ? 0.7 : 0.9);
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, t * 0.75, t * 0.75 + Math.PI * 0.35);
        ctx.stroke();
      } else if (st.orbStyle === "glass") {
        // Pure serene luminous sphere
        const r = baseR * (1.16 + smoothLevel * 0.14);
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();

        const baseGrad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
        baseGrad.addColorStop(0, rgba(primary, 0.96));
        baseGrad.addColorStop(1, rgba(secondary, 0.9));
        ctx.fillStyle = baseGrad;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

        ctx.globalCompositeOperation = "screen";
        const lobes = [
          { rgb: secondary, ox: Math.cos(t * 0.85) * r * 0.36, oy: Math.sin(t * 0.68) * r * 0.3, rad: r * 0.82 },
          { rgb: [255, 255, 255] as [number, number, number], ox: Math.cos(t * 0.5 + 2.4) * r * 0.24, oy: -r * 0.32 + Math.sin(t * 0.8) * r * 0.1, rad: r * 0.55 },
        ];
        for (const l of lobes) {
          const g = ctx.createRadialGradient(cx + l.ox, cy + l.oy, 0, cx + l.ox, cy + l.oy, l.rad);
          g.addColorStop(0, rgba(l.rgb, 0.45 + smoothLevel * 0.2));
          g.addColorStop(1, rgba(l.rgb, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx + l.ox, cy + l.oy, l.rad, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        ctx.strokeStyle = rgba([255, 255, 255], dark ? 0.28 : 0.72);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // Classic minimalist J.A.R.V.I.S. orbital core (sleek concentric hairline arcs + radiant plasma core)
        const coreR = baseR * (0.76 + smoothLevel * 0.14);

        // Outer hairline ring with 3 quiet segmented arcs
        const outerR = baseR * (1.62 + smoothLevel * 0.08);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * 0.22);
        ctx.strokeStyle = rgba(primary, dark ? 0.24 : 0.28);
        ctx.lineWidth = 1;
        for (let i = 0; i < 3; i++) {
          const start = (i * Math.PI * 2) / 3 + 0.18;
          ctx.beginPath();
          ctx.arc(0, 0, outerR, start, start + Math.PI * 0.42);
          ctx.stroke();
        }
        ctx.restore();

        // Mid counter-rotating segmented precision arcs
        const midR = baseR * (1.36 + smoothLevel * 0.11);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-t * 0.38);
        ctx.lineCap = "round";
        ctx.strokeStyle = rgba(secondary, dark ? 0.62 : 0.68);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, midR, 0.1, 1.55);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, midR, Math.PI + 0.25, Math.PI + 1.45);
        ctx.stroke();

        // Subtle secondary fine ring
        ctx.strokeStyle = rgba(primary, dark ? 0.18 : 0.2);
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(0, 0, midR - 9, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Delicate radial audio shimmer ticks around inner orbit
        const tickCount = 48;
        const tickInner = baseR * (1.06 + smoothLevel * 0.06);
        for (let i = 0; i < tickCount; i++) {
          const angle = (i / tickCount) * Math.PI * 2 + t * 0.12;
          let amp = 0.08 + 0.05 * Math.sin(t * 2 + i * 0.5);
          if (st.mode === "listening" && freqDataRef.current) {
            const idx = Math.floor((i / tickCount) * Math.min(48, freqDataRef.current.length));
            amp = Math.max(amp, (freqDataRef.current[idx] / 255) * 0.9);
          } else if (st.mode === "speaking") {
            amp = 0.18 + 0.55 * Math.abs(Math.sin(t * 5.2 + i * 0.65)) * smoothLevel;
          } else if (st.mode === "thinking") {
            amp = 0.15 + 0.35 * Math.max(0, Math.sin(t * 4.5 - i * 0.35));
          }
          const len = baseR * (0.04 + amp * 0.18);
          const x1 = cx + Math.cos(angle) * tickInner;
          const y1 = cy + Math.sin(angle) * tickInner;
          const x2 = cx + Math.cos(angle) * (tickInner + len);
          const y2 = cy + Math.sin(angle) * (tickInner + len);
          ctx.strokeStyle = rgba(i % 2 === 0 ? primary : secondary, dark ? 0.28 + amp * 0.55 : 0.32 + amp * 0.5);
          ctx.lineWidth = i % 4 === 0 ? 1.5 : 0.9;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }

        // Luminous inner core sphere
        const coreGrad = ctx.createRadialGradient(
          cx - coreR * 0.22,
          cy - coreR * 0.24,
          coreR * 0.08,
          cx,
          cy,
          coreR
        );
        coreGrad.addColorStop(0, "rgba(255, 255, 255, 0.96)");
        coreGrad.addColorStop(0.28, rgba(secondary, 0.95));
        coreGrad.addColorStop(0.7, rgba(primary, 0.9));
        coreGrad.addColorStop(1, rgba(primary, 0.18));
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp glowing inner core ring
        ctx.strokeStyle = rgba([255, 255, 255], dark ? 0.42 : 0.72);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * 0.88, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Shutdown countdown arc overlay
      if (st.mode === "alert" && typeof st.countdownSec === "number") {
        const frac = Math.max(0, Math.min(1, st.countdownSec / 15));
        const arcR = baseR * 1.48;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, arcR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.font = `600 ${Math.round(size * 0.095)}px "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(st.countdownSec), cx, cy);
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [audioLevelRef, freqDataRef]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={
        mode === "listening"
          ? "Stop listening"
          : mode === "speaking"
          ? "Stop speaking"
          : "Speak to Jarvis"
      }
      className="relative flex items-center justify-center w-full h-full max-w-[420px] max-h-[420px] mx-auto cursor-pointer rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-transform duration-200 hover:scale-[1.015] active:scale-[0.98]"
    >
      <canvas ref={canvasRef} className="block" />
    </button>
  );
}
