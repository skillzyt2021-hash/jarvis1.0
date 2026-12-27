// Procedural Web Audio API sound effects for J.A.R.V.I.S. HUD

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const AudioContextCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return null;
    audioCtx = new AudioContextCtor();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(
  freq: number,
  endFreq: number,
  duration: number,
  type: OscillatorType,
  gainPeak: number,
  delay = 0
): void {
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + Math.min(0.02, duration * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playSfx(
  kind: "wake" | "confirm" | "toggle" | "error" | "alert" | "boot" | "interrupt",
  enabled: boolean
): void {
  if (!enabled) return;
  try {
    switch (kind) {
      case "boot":
        playTone(220, 440, 0.22, "sine", 0.04, 0);
        playTone(440, 660, 0.26, "triangle", 0.035, 0.09);
        playTone(660, 880, 0.34, "sine", 0.03, 0.2);
        break;
      case "wake":
        playTone(580, 820, 0.11, "sine", 0.055, 0);
        playTone(880, 1180, 0.14, "sine", 0.045, 0.07);
        break;
      case "confirm":
        playTone(640, 920, 0.09, "sine", 0.04, 0);
        playTone(960, 960, 0.07, "sine", 0.025, 0.05);
        break;
      case "toggle":
        playTone(520, 740, 0.065, "triangle", 0.035, 0);
        break;
      case "interrupt":
        playTone(500, 260, 0.09, "sine", 0.04, 0);
        break;
      case "error":
        playTone(280, 200, 0.16, "sawtooth", 0.03, 0);
        playTone(210, 160, 0.18, "sawtooth", 0.025, 0.1);
        break;
      case "alert":
        playTone(720, 520, 0.14, "triangle", 0.05, 0);
        playTone(720, 520, 0.14, "triangle", 0.05, 0.19);
        break;
    }
  } catch {
    // Ignore autoplay errors silently
  }
}
