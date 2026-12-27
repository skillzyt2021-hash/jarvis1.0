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
  maxSize?: number;
  onClick?: () => void;
}

interface DustParticle {
  angle: number;
  radiusFrac: number;
  speed: number;
  size: number;
  alpha: number;
  phase: number;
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
  maxSize = 460,
  onClick,
}: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef({ tx: 0, ty: 0, x: 0, y: 0, hovered: false });
  const stateRef = useRef({
    mode,
    colors,
    orbStyle,
    countdownSec: countdownSec ?? null,
    maxSize,
  });

  useEffect(() => {
    stateRef.current = {
      mode,
      colors,
      orbStyle,
      countdownSec: countdownSec ?? null,
      maxSize,
    };
  }, [mode, colors, orbStyle, countdownSec, maxSize]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const particles: DustParticle[] = Array.from({ length: 34 }, (_, i) => ({
      angle: (i / 34) * Math.PI * 2 + Math.random() * 0.4,
      radiusFrac: 1.18 + Math.random() * 0.62,
      speed: (0.1 + Math.random() * 0.22) * (i % 2 === 0 ? 1 : -1),
      size: 0.9 + Math.random() * 1.9,
      alpha: 0.22 + Math.random() * 0.5,
      phase: Math.random() * Math.PI * 2,
    }));

    let rafId = 0;
    let t = 0;
    let lastTs = performance.now();
    let smoothLevel = 0;
    let hoverBoost = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const cap = stateRef.current.maxSize;
      const size = Math.max(150, Math.min(rect.width, rect.height, cap));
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
      const ptr = pointerRef.current;

      // Smooth spring parallax toward cursor
      ptr.x += (ptr.tx - ptr.x) * Math.min(1, dt * 6);
      ptr.y += (ptr.ty - ptr.y) * Math.min(1, dt * 6);
      hoverBoost += ((ptr.hovered ? 1 : 0) - hoverBoost) * Math.min(1, dt * 6);

      const speed =
        st.mode === "thinking"
          ? 2.25
          : st.mode === "listening"
          ? 1.8
          : st.mode === "speaking"
          ? 1.95
          : st.mode === "alert"
          ? 2.7
          : 0.7;

      if (!reduceMotion) t += dt * speed;

      let target = audioLevelRef.current;
      if (st.mode === "speaking") {
        target = Math.max(
          target,
          0.34 + 0.3 * Math.abs(Math.sin(t * 4.4)) + 0.16 * Math.abs(Math.cos(t * 7.3))
        );
      } else if (st.mode === "thinking") {
        target = 0.28 + 0.12 * Math.sin(t * 3.8);
      } else if (st.mode === "alert") {
        target = 0.48 + 0.24 * Math.abs(Math.sin(t * 5.2));
      } else if (st.mode === "standby") {
        target = 0.07 + 0.035 * Math.sin(t * 1.35) + hoverBoost * 0.05;
      } else if (st.mode === "listening" && freqDataRef.current) {
        let sum = 0;
        for (let i = 0; i < Math.min(32, freqDataRef.current.length); i++) {
          sum += freqDataRef.current[i];
        }
        target = Math.max(target, Math.min(1, sum / (32 * 110)));
      }
      smoothLevel += (target - smoothLevel) * Math.min(1, dt * 9);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = canvas.width / dpr;
      const cx = size / 2 + ptr.x * size * 0.025;
      const cy = size / 2 + ptr.y * size * 0.025;
      const baseR = size * 0.235;

      const primary: [number, number, number] =
        st.mode === "alert" ? [244, 63, 94] : hexToRgb(st.colors.primary, [34, 211, 238]);
      const secondary: [number, number, number] =
        st.mode === "alert" ? [251, 146, 60] : hexToRgb(st.colors.secondary, [14, 165, 233]);

      const style =
        st.orbStyle === "classic"
          ? "reactor"
          : st.orbStyle === "glass"
          ? "liquid"
          : st.orbStyle;

      ctx.clearRect(0, 0, size, size);

      // Deep atmospheric aura wash
      const washR = size * (0.48 + smoothLevel * 0.05);
      const wash = ctx.createRadialGradient(cx, cy, baseR * 0.08, cx, cy, washR);
      wash.addColorStop(
        0,
        rgba(primary, dark ? 0.26 + smoothLevel * 0.16 : 0.2 + smoothLevel * 0.1)
      );
      wash.addColorStop(0.42, rgba(secondary, dark ? 0.09 + smoothLevel * 0.05 : 0.06));
      wash.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = wash;
      ctx.beginPath();
      ctx.arc(cx, cy, washR, 0, Math.PI * 2);
      ctx.fill();

      // Subtle drifting orbital dust particles
      if (!reduceMotion && size >= 200) {
        for (const p of particles) {
          p.angle += dt * p.speed * (0.7 + smoothLevel * 1.6);
          const pr = baseR * (p.radiusFrac + smoothLevel * 0.1 + Math.sin(t + p.phase) * 0.04);
          const px = cx + Math.cos(p.angle) * pr;
          const py = cy + Math.sin(p.angle) * pr;
          const flicker = 0.55 + 0.45 * Math.sin(t * 2.2 + p.phase);
          ctx.fillStyle = rgba(
            p.alpha > 0.48 ? secondary : primary,
            p.alpha * flicker * (dark ? 0.65 : 0.48)
          );
          ctx.beginPath();
          ctx.arc(px, py, p.size * (size / 420), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (style === "halo") {
        // Minimalist luminous aperture halo
        const ringR = baseR * (1.28 + smoothLevel * 0.2);

        // Soft echo rings
        for (let i = 1; i <= 2; i++) {
          ctx.strokeStyle = rgba(primary, (dark ? 0.12 : 0.15) / i);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cx, cy, ringR * (1 + i * 0.18 + Math.sin(t * 1.1 + i) * 0.025), 0, Math.PI * 2);
          ctx.stroke();
        }

        // Conic-style glowing gradient ring
        const grad = ctx.createLinearGradient(cx - ringR, cy - ringR, cx + ringR, cy + ringR);
        grad.addColorStop(0, rgba(primary, 0.98));
        grad.addColorStop(0.5, rgba(secondary, 0.95));
        grad.addColorStop(1, rgba(primary, 0.72));
        ctx.strokeStyle = grad;
        ctx.lineWidth = 3 + smoothLevel * 4;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();

        // Sweeping specular energy arc
        ctx.strokeStyle = rgba([255, 255, 255], dark ? 0.8 : 0.92);
        ctx.lineWidth = 1.8;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, t * 0.9, t * 0.9 + Math.PI * 0.42);
        ctx.stroke();

        // Quiet inner glass disc
        const innerR = ringR * 0.54;
        const innerGrad = ctx.createRadialGradient(
          cx - innerR * 0.2,
          cy - innerR * 0.2,
          innerR * 0.05,
          cx,
          cy,
          innerR
        );
        innerGrad.addColorStop(0, rgba(secondary, dark ? 0.3 : 0.22));
        innerGrad.addColorStop(1, rgba(primary, 0.02));
        ctx.fillStyle = innerGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
        ctx.fill();
      } else if (style === "liquid") {
        // Organic morphing liquid-glass voice sphere
        const pts = 96;
        const outerR = baseR * (1.2 + smoothLevel * 0.14);

        const drawBlob = (radScale: number, wobble: number, phaseOffset: number, fill: CanvasGradient) => {
          ctx.beginPath();
          for (let i = 0; i <= pts; i++) {
            const a = (i / pts) * Math.PI * 2;
            const n =
              Math.sin(a * 3 + t * 1.4 + phaseOffset) * 0.5 +
              Math.cos(a * 5 - t * 1.1 + phaseOffset * 0.7) * 0.3 +
              Math.sin(a * 2 + t * 0.8) * 0.2;
            const rr = outerR * radScale * (1 + n * wobble * (0.04 + smoothLevel * 0.12));
            const x = cx + Math.cos(a) * rr;
            const y = cy + Math.sin(a) * rr;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
        };

        // Faint outer liquid ripple
        ctx.save();
        const rippleG = ctx.createRadialGradient(cx, cy, outerR * 0.4, cx, cy, outerR * 1.38);
        rippleG.addColorStop(0, rgba(primary, 0.08 + smoothLevel * 0.12));
        rippleG.addColorStop(1, rgba(secondary, 0));
        drawBlob(1.18, 1.35, 1.1, rippleG);
        ctx.restore();

        // Clipped main liquid sphere with internal screen-blended plasma lobes
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i <= pts; i++) {
          const a = (i / pts) * Math.PI * 2;
          const n =
            Math.sin(a * 3 + t * 1.3) * 0.55 +
            Math.cos(a * 4 - t * 1.05) * 0.32 +
            Math.sin(a * 6 + t * 1.6) * 0.13;
          const rr = outerR * (1 + n * (0.028 + smoothLevel * 0.095));
          const x = cx + Math.cos(a) * rr;
          const y = cy + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.clip();

        const baseGrad = ctx.createLinearGradient(cx - outerR, cy - outerR, cx + outerR, cy + outerR);
        baseGrad.addColorStop(0, rgba(primary, 0.96));
        baseGrad.addColorStop(0.55, rgba(secondary, 0.92));
        baseGrad.addColorStop(1, rgba(primary, 0.85));
        ctx.fillStyle = baseGrad;
        ctx.fillRect(cx - outerR * 1.4, cy - outerR * 1.4, outerR * 2.8, outerR * 2.8);

        ctx.globalCompositeOperation = "screen";
        const lobes: Array<{ rgb: [number, number, number]; ox: number; oy: number; rad: number; a: number }> = [
          { rgb: secondary, ox: Math.cos(t * 0.9) * outerR * 0.42, oy: Math.sin(t * 0.72) * outerR * 0.34, rad: outerR * 0.95, a: 0.52 },
          { rgb: primary, ox: Math.cos(t * 0.65 + 2.1) * outerR * 0.38, oy: Math.sin(t * 0.85 + 1.4) * outerR * 0.35, rad: outerR * 0.85, a: 0.45 },
          { rgb: [255, 255, 255], ox: -outerR * 0.25 + Math.cos(t * 0.5) * outerR * 0.14, oy: -outerR * 0.32 + Math.sin(t * 0.7) * outerR * 0.12, rad: outerR * 0.62, a: 0.55 },
        ];
        for (const l of lobes) {
          const g = ctx.createRadialGradient(cx + l.ox, cy + l.oy, 0, cx + l.ox, cy + l.oy, l.rad);
          g.addColorStop(0, rgba(l.rgb, l.a + smoothLevel * 0.16));
          g.addColorStop(1, rgba(l.rgb, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx + l.ox, cy + l.oy, l.rad, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Crisp glass specular rim
        ctx.strokeStyle = rgba([255, 255, 255], dark ? 0.32 : 0.76);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        for (let i = 0; i <= pts; i++) {
          const a = (i / pts) * Math.PI * 2;
          const n =
            Math.sin(a * 3 + t * 1.3) * 0.55 +
            Math.cos(a * 4 - t * 1.05) * 0.32 +
            Math.sin(a * 6 + t * 1.6) * 0.13;
          const rr = outerR * (1 + n * (0.028 + smoothLevel * 0.095));
          const x = cx + Math.cos(a) * rr;
          const y = cy + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
      } else {
        // Flagship Fusion Reactor Core: tilted orbital ellipses + segmented precision HUD + harmonic spectrum
        const coreR = baseR * (0.72 + smoothLevel * 0.13);

        // Tilted 3D orbital energy ribbons
        ctx.save();
        ctx.translate(cx, cy);
        for (let i = 0; i < 2; i++) {
          ctx.save();
          ctx.rotate((i === 0 ? 0.52 : -0.68) + t * (i === 0 ? 0.16 : -0.14));
          ctx.strokeStyle = rgba(i === 0 ? primary : secondary, dark ? 0.22 + smoothLevel * 0.2 : 0.28);
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.ellipse(0, 0, baseR * 1.78, baseR * 0.62, 0, 0, Math.PI * 2);
          ctx.stroke();

          // Orbiting energy node on each ellipse
          const nodeAngle = t * (i === 0 ? 1.15 : -1.45) + i * 2.2;
          const nx = Math.cos(nodeAngle) * baseR * 1.78;
          const ny = Math.sin(nodeAngle) * baseR * 0.62;
          ctx.fillStyle = rgba(i === 0 ? secondary : [255, 255, 255], 0.9);
          ctx.beginPath();
          ctx.arc(nx, ny, 2.2 * (size / 400) + smoothLevel * 1.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();

        // Outer quiet segmented compass ring
        const outerR = baseR * (1.58 + smoothLevel * 0.06);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(t * 0.2);
        ctx.strokeStyle = rgba(primary, dark ? 0.24 : 0.28);
        ctx.lineWidth = 1;
        for (let i = 0; i < 4; i++) {
          const start = (i * Math.PI) / 2 + 0.18;
          ctx.beginPath();
          ctx.arc(0, 0, outerR, start, start + Math.PI * 0.28);
          ctx.stroke();
        }
        ctx.restore();

        // Mid counter-rotating precision power arcs
        const midR = baseR * (1.33 + smoothLevel * 0.1);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-t * 0.42);
        ctx.lineCap = "round";
        ctx.strokeStyle = rgba(secondary, dark ? 0.72 : 0.76);
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.arc(0, 0, midR, 0.08, 1.48);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, midR, Math.PI + 0.2, Math.PI + 1.52);
        ctx.stroke();

        ctx.strokeStyle = rgba(primary, dark ? 0.3 : 0.32);
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, midR - 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // Radial harmonic spectrum ticks reacting to real mic / speech
        const tickCount = 64;
        const tickInner = baseR * (1.0 + smoothLevel * 0.06);
        for (let i = 0; i < tickCount; i++) {
          const angle = (i / tickCount) * Math.PI * 2 + t * 0.1;
          let amp = 0.09 + 0.06 * Math.sin(t * 2.2 + i * 0.45);
          if (st.mode === "listening" && freqDataRef.current) {
            const idx = Math.floor((i / tickCount) * Math.min(48, freqDataRef.current.length));
            amp = Math.max(amp, (freqDataRef.current[idx] / 255) * 0.95);
          } else if (st.mode === "speaking") {
            amp = 0.2 + 0.58 * Math.abs(Math.sin(t * 5.4 + i * 0.58)) * smoothLevel;
          } else if (st.mode === "thinking") {
            amp = 0.16 + 0.4 * Math.max(0, Math.sin(t * 4.8 - i * 0.32));
          }
          const len = baseR * (0.045 + amp * 0.2);
          ctx.strokeStyle = rgba(
            i % 2 === 0 ? primary : secondary,
            dark ? 0.32 + amp * 0.58 : 0.34 + amp * 0.54
          );
          ctx.lineWidth = i % 4 === 0 ? 1.8 : 1;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * tickInner, cy + Math.sin(angle) * tickInner);
          ctx.lineTo(cx + Math.cos(angle) * (tickInner + len), cy + Math.sin(angle) * (tickInner + len));
          ctx.stroke();
        }

        // Luminous glass plasma core
        const coreGrad = ctx.createRadialGradient(
          cx - coreR * 0.24,
          cy - coreR * 0.26,
          coreR * 0.06,
          cx,
          cy,
          coreR
        );
        coreGrad.addColorStop(0, "rgba(255, 255, 255, 0.98)");
        coreGrad.addColorStop(0.24, rgba(secondary, 0.96));
        coreGrad.addColorStop(0.68, rgba(primary, 0.92));
        coreGrad.addColorStop(1, rgba(primary, 0.14));
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
        ctx.fill();

        // Inner caustic aperture ring
        ctx.strokeStyle = rgba([255, 255, 255], dark ? 0.52 : 0.78);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * 0.84, 0, Math.PI * 2);
        ctx.stroke();

        // Center micro-iris ring
        ctx.strokeStyle = rgba([255, 255, 255], dark ? 0.72 : 0.88);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR * (0.34 + smoothLevel * 0.08), 0, Math.PI * 2);
        ctx.stroke();
      }

      // Shutdown countdown arc overlay
      if (st.mode === "alert" && typeof st.countdownSec === "number") {
        const frac = Math.max(0, Math.min(1, st.countdownSec / 15));
        const arcR = baseR * 1.44;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.94)";
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(cx, cy, arcR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.font = `600 ${Math.round(size * 0.1)}px "Outfit", sans-serif`;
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

  const handleMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    pointerRef.current.tx = Math.max(-1, Math.min(1, nx));
    pointerRef.current.ty = Math.max(-1, Math.min(1, ny));
    pointerRef.current.hovered = true;
  };

  const handleLeave = () => {
    pointerRef.current.tx = 0;
    pointerRef.current.ty = 0;
    pointerRef.current.hovered = false;
  };

  return (
    <button
      type="button"
      onClick={onClick}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      aria-label={
        mode === "listening"
          ? "Stop listening"
          : mode === "speaking"
          ? "Stop speaking"
          : "Speak to Jarvis"
      }
      className="relative flex items-center justify-center w-full h-full mx-auto cursor-pointer rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-transform duration-200 hover:scale-[1.015] active:scale-[0.98]"
      style={{ maxWidth: maxSize, maxHeight: maxSize }}
    >
      <canvas ref={canvasRef} className="block" />
    </button>
  );
}
