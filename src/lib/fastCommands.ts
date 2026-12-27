import type { HardwareState, HudAction, JarvisSettings, Routine } from "../types";
import { resolveColorHex } from "./defaults";

/**
 * Dictation punctuation formatter (fixes the old duplicate-handler bug).
 * Turns spoken words like "full stop", "comma", "question mark",
 * "exclamation mark", and "then press enter" into crisp formatted text.
 */
export function punctuate(raw: string): { text: string; pressEnter: boolean } {
  let pressEnter = false;
  let s = raw.trim();

  // Detect trailing enter command ("then press enter", "and press enter", "press enter", "presenter")
  const enterRe = /(?:,?\s*(?:then|and)?\s*(?:press\s+enter|hit\s+enter|presenter)\.?)$/i;
  if (enterRe.test(s)) {
    pressEnter = true;
    s = s.replace(enterRe, "").trim();
  }

  // Replace spoken punctuation tokens
  s = s
    .replace(/\s*,?\s*\bfull stop\b\.?/gi, ".")
    .replace(/\s*,?\s*\bperiod\b\.?/gi, ".")
    .replace(/\s*,?\s*\bcomma\b,?/gi, ",")
    .replace(/\s*,?\s*\bquestion mark\b\??/gi, "?")
    .replace(/\s*,?\s*\bexclamation mark\b!?/gi, "!")
    .replace(/\s*,?\s*\bexclamation point\b!?/gi, "!")
    .replace(/\s*,?\s*\bcolon\b:?/gi, ":")
    .replace(/\s*,?\s*\bsemi[\s-]?colon\b;?/gi, ";")
    .replace(/\s*,?\s*\bnew line\b/gi, "\n");

  // Clean spacing around punctuation and collapse repeated spaces
  s = s
    .replace(/\s+([.,?!:;])/g, "$1")
    .replace(/([.,?!:;])([^\s\n.,?!:;])/g, "$1 $2")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\.{2,}/g, ".")
    .trim();

  // Capitalize start of text and letters after sentence-ending punctuation
  s = s.replace(/(^|[.?!]\s+|\n)([a-z])/g, (_m, prefix: string, ch: string) => prefix + ch.toUpperCase());

  return { text: s, pressEnter };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseWakePhrases(customPhrase?: string): string[] {
  const raw = (customPhrase || "").trim();
  if (!raw) return ["hey jarvis"];
  const list = raw
    .split(",")
    .map((p) => p.trim().toLowerCase().replace(/\s+/g, " "))
    .filter(Boolean);
  return list.length > 0 ? list : ["hey jarvis"];
}

function buildWakePattern(phrase: string): RegExp {
  if (/^(?:(?:hey|hi|ok|okay|yo)\s+)?jarv(?:is|es|ys|s)?$/i.test(phrase)) {
    return /\b(?:hey|hay|hi|yo|ok|okay)?\s*jarv(?:is|es|ys|s)?\b[,.!?\s]*(.*)$/i;
  }
  const words = phrase.split(/\s+/).map(escapeRegex);
  if (words.length === 1) {
    return new RegExp(`\\b(?:hey|hay|hi|yo|ok|okay)?\\s*${words[0]}\\b[,.!?\\s]*(.*)$`, "i");
  }
  return new RegExp(`\\b${words.join("\\s+")}\\b[,.!?\\s]*(.*)$`, "i");
}

// Common Dublin-accent & Whisper STT ghost/typo cleanup
export function normalizeTranscript(raw: string, customPhrase?: string): string {
  let s = raw.trim();
  if (!s) return "";
  s = s
    .replace(/\bsotify\b/gi, "spotify")
    .replace(/\bspot if i\b/gi, "spotify")
    .replace(/\bpresenter\b/gi, "press enter")
    .replace(/\bthe girls\b/gi, "the gills")
    .replace(/\bvivladi\b/gi, "vivaldi")
    .replace(/\b(i'm on|on) the plug\b/gi, "turn on the plug")
    .replace(/\b(on) the light\b/gi, "turn on the light")
    .replace(/\b(on) the bulb\b/gi, "turn on the bulb")
    .replace(/\bwhat time is up\b/gi, "what time is it");

  for (const phrase of parseWakePhrases(customPhrase)) {
    const words = phrase.split(/\s+/).map(escapeRegex);
    const prefixRe = /^(?:(?:hey|hi|ok|okay|yo)\s+)?jarv(?:is|es|ys|s)?$/i.test(phrase)
      ? /^(?:hey|hay|hi|ok|okay|yo)\s+jarv(?:is|es|ys|s)?[,.!?\s]*/i
      : words.length === 1
      ? new RegExp(`^(?:(?:hey|hay|hi|ok|okay|yo)\\s+)?${words[0]}[,.!?\\s]*`, "i")
      : new RegExp(`^${words.join("\\s+")}[,.!?\\s]*`, "i");
    s = s.replace(prefixRe, "");
  }
  return s.trim();
}

export function isGhostTranscript(raw: string): boolean {
  const cleaned = raw.trim().toLowerCase().replace(/[.?!,]/g, "");
  if (!cleaned) return true;
  const ghosts = new Set([
    "you",
    "thank you",
    "thanks for watching",
    "bye",
    "subtitles by",
    "amara.org",
    "hmm",
    "uh",
    "um",
    "oh",
    "so",
    "and",
    "the",
  ]);
  return ghosts.has(cleaned);
}

export function matchesWakeWord(raw: string, customPhrase?: string): { matched: boolean; remainder: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { matched: false, remainder: "" };
  for (const phrase of parseWakePhrases(customPhrase)) {
    const m = trimmed.match(buildWakePattern(phrase));
    if (m) {
      return { matched: true, remainder: (m[1] || "").trim() };
    }
  }
  return { matched: false, remainder: "" };
}

export interface FastCommandResult {
  reply: string;
  actions: HudAction[];
}

function splitMultiCommand(input: string): string[] {
  // Never split inside a dictation "type ..." command
  if (/^\s*type\b/i.test(input)) return [input.trim()];

  // Don't split questions or conversational prompts with "and"
  if (/^(what|why|how|who|when|where|tell me|explain|is|are|can you explain)/i.test(input.trim())) {
    return [input.trim()];
  }

  return input
    .split(/\s*(?:,\s*then\s+|\bthen\b|;\s*|,\s*and\s+|\band\s+(?=(?:turn|switch|make|set|dim|open|play|pause|resume|next|lock|shut|cancel|volume|mute|unmute|search|press)\b))/i)
    .map((p) => p.trim())
    .filter(Boolean);
}

function parseSingle(
  raw: string,
  settings: JarvisSettings,
  hardware: HardwareState,
  routines: Routine[]
): FastCommandResult | null {
  const cleaned = raw.trim();
  const lower = cleaned.toLowerCase().replace(/[.?!]+$/, "").trim();

  // Safety negation: "don't turn on the plug"
  if (/^(?:don'?t|do not|never)\s+/i.test(lower)) {
    return { reply: "Understood, sir. Leaving that untouched.", actions: [] };
  }

  // Cancel shutdown
  if (/(?:cancel|stop|abort)\s+(?:the\s+)?shut\s*down/i.test(lower)) {
    return {
      reply: "Shutdown sequence aborted, sir.",
      actions: [{ type: "laptop_power", args: { action: "cancel_shutdown" } }],
    };
  }

  // Shutdown
  if (/^(?:please\s+)?shut\s*down(?:\s+(?:the|my)\s+(?:laptop|pc|computer))?$/i.test(lower)) {
    return {
      reply: "Initiating shutdown in 15 seconds, sir. Say cancel shutdown to abort.",
      actions: [{ type: "laptop_power", args: { action: "shutdown" } }],
    };
  }

  // Lock laptop
  if (/\block\s+(?:my\s+|the\s+)?(?:laptop|pc|computer|screen)\b/i.test(lower)) {
    return {
      reply: `Locking ${settings.laptopName}, sir.`,
      actions: [{ type: "laptop_power", args: { action: "lock" } }],
    };
  }

  // Screenshot
  if (/\b(?:take\s+a\s+)?screenshot\b/i.test(lower)) {
    return {
      reply: "Screen capture logged, sir.",
      actions: [{ type: "laptop_power", args: { action: "screenshot" } }],
    };
  }

  // Named routines
  for (const r of routines) {
    const rName = r.name.toLowerCase();
    if (lower === rName || lower === `run ${rName}` || lower === `start ${rName}` || lower === `activate ${rName}`) {
      return {
        reply: `Running ${r.name}, sir.`,
        actions: [{ type: "run_routine", args: { name: r.name } }],
      };
    }
  }

  // Time
  if (/(?:what\s+time\s+is\s+it|^time$|current\s+time|time\s+please)/i.test(lower)) {
    const wants24 = /\b24\s*-?\s*hour\b/i.test(lower);
    const wants12 = /\b12\s*-?\s*hour\b/i.test(lower);
    const hour12 = wants12 ? true : wants24 ? false : settings.timeFormat === "12h";
    const now = new Date();
    const formatted = now.toLocaleTimeString("en-IE", {
      hour: "numeric",
      minute: "2-digit",
      hour12,
    });
    const day = now.toLocaleDateString("en-IE", { weekday: "long" });
    return {
      reply: `It's ${formatted} on ${day}, sir.`,
      actions: [],
    };
  }

  // Direct typing with punctuation
  const typeMatch = cleaned.match(/^(?:please\s+)?type\s+(.+)$/i);
  if (typeMatch) {
    const { text, pressEnter } = punctuate(typeMatch[1]);
    return {
      reply: pressEnter ? "Typed and sent, sir." : "Typed into the dictation pad, sir.",
      actions: [{ type: "type_text", args: { text, press_enter: pressEnter } }],
    };
  }

  // Press enter
  if (/^press\s+enter$/i.test(lower)) {
    return {
      reply: "Enter pressed, sir.",
      actions: [{ type: "type_text", args: { text: "", press_enter: true } }],
    };
  }

  // Plug control
  const plugMatch = lower.match(/\b(?:turn|switch)\s+(on|off)\s+(?:the\s+)?(?:smart\s+)?plug\b|\b(?:the\s+)?plug\s+(on|off)\b/i);
  if (plugMatch) {
    const state = (plugMatch[1] || plugMatch[2]).toLowerCase();
    return {
      reply: `Of course, sir. The plug is ${state}.`,
      actions: [{ type: "control_plug", args: { state } }],
    };
  }

  // Bulb off / on
  const bulbPowerMatch = lower.match(/\b(?:turn|switch)\s+(on|off)\s+(?:the\s+)?(?:bulb|light|lights|lamp)\b|\b(?:bulb|light|lights|lamp)\s+(on|off)\b/i);
  if (bulbPowerMatch) {
    const power = (bulbPowerMatch[1] || bulbPowerMatch[2]).toLowerCase();
    return {
      reply: `The bulb is ${power}, sir.`,
      actions: [{ type: "control_bulb", args: { power } }],
    };
  }

  // Dim lights
  if (/\bdim\s+(?:the\s+)?(?:bulb|light|lights|lamp)\b/i.test(lower)) {
    const pctMatch = lower.match(/(\d{1,3})\s*(?:%|percent)?/);
    const brightness = pctMatch ? Math.min(100, Math.max(5, Number(pctMatch[1]))) : 25;
    return {
      reply: `Dimming the bulb to ${brightness} percent, sir.`,
      actions: [{ type: "control_bulb", args: { power: "on", brightness } }],
    };
  }

  // Bulb color and/or brightness
  if (/\b(?:bulb|light|lights|lamp)\b/i.test(lower)) {
    const colorMatch = lower.match(
      /\b(cyan|aqua|blue|red|crimson|orange|amber|gold|yellow|green|emerald|purple|violet|pink|magenta|warm white|warm|white|daylight)\b/i
    );
    const pctMatch = lower.match(/\b(\d{1,3})\s*(?:%|percent)\b|\bto\s+(\d{1,3})\b|\bat\s+(\d{1,3})\b/i);
    if (colorMatch || pctMatch) {
      const args: Record<string, unknown> = { power: "on" };
      const parts: string[] = [];
      if (colorMatch) {
        const resolved = resolveColorHex(colorMatch[1]);
        if (resolved) {
          args.color = resolved.name.toLowerCase();
          parts.push(resolved.name.toLowerCase());
        }
      }
      if (pctMatch) {
        const pct = Math.min(100, Math.max(1, Number(pctMatch[1] || pctMatch[2] || pctMatch[3])));
        args.brightness = pct;
        parts.push(`at ${pct} percent`);
      }
      return {
        reply: `Bulb set to ${parts.join(" ")}, sir.`,
        actions: [{ type: "control_bulb", args }],
      };
    }
  }

  // Volume
  if (/\b(?:unmute)\b/i.test(lower)) {
    return { reply: "Audio restored, sir.", actions: [{ type: "control_volume", args: { action: "unmute" } }] };
  }
  if (/\b(?:mute)\b/i.test(lower)) {
    return { reply: "Muted, sir.", actions: [{ type: "control_volume", args: { action: "mute" } }] };
  }
  const volSetMatch = lower.match(/\b(?:set\s+)?volume\s+(?:to\s+)?(\d{1,3})\s*%?/i);
  if (volSetMatch) {
    const level = Math.min(100, Math.max(0, Number(volSetMatch[1])));
    return {
      reply: `Volume set to ${level} percent, sir.`,
      actions: [{ type: "control_volume", args: { action: "set", level } }],
    };
  }
  if (/\b(?:turn\s+(?:the\s+)?)?volume\s+up\b|\blouder\b/i.test(lower)) {
    return {
      reply: "Volume increased, sir.",
      actions: [{ type: "control_volume", args: { action: "up" } }],
    };
  }
  if (/\b(?:turn\s+(?:the\s+)?)?volume\s+down\b|\bquieter\b/i.test(lower)) {
    return {
      reply: "Volume lowered, sir.",
      actions: [{ type: "control_volume", args: { action: "down" } }],
    };
  }

  // Spotify / Music
  if (/^(?:pause|stop\s+music|pause\s+music|pause\s+spotify)$/i.test(lower)) {
    return {
      reply: "Playback paused, sir.",
      actions: [{ type: "control_spotify", args: { action: "pause" } }],
    };
  }
  if (/^(?:resume|unpause|resume\s+music|continue\s+playing)$/i.test(lower)) {
    return {
      reply: "Resuming playback, sir.",
      actions: [{ type: "control_spotify", args: { action: "resume" } }],
    };
  }
  if (/^(?:next\s+song|next\s+track|skip|skip\s+song)$/i.test(lower)) {
    return {
      reply: "Skipping to the next track, sir.",
      actions: [{ type: "control_spotify", args: { action: "next" } }],
    };
  }
  if (/^(?:previous\s+song|previous\s+track|last\s+song|go\s+back)$/i.test(lower)) {
    return {
      reply: "Returning to the previous track, sir.",
      actions: [{ type: "control_spotify", args: { action: "previous" } }],
    };
  }
  const playMatch = cleaned.match(/^play\s+(.+?)(?:\s+on\s+(spotify|youtube))?$/i);
  if (playMatch && !/\b(?:game|video)\b/i.test(lower)) {
    const query = playMatch[1].trim();
    const platform = (playMatch[2] || "spotify").toLowerCase();
    return {
      reply: `Playing ${query} on ${platform === "youtube" ? "YouTube" : "Spotify"}, sir.`,
      actions: [{ type: "control_spotify", args: { action: "play", query, platform } }],
    };
  }

  // Open new tab
  if (/\bopen\s+(?:a\s+)?new\s+(?:vivaldi\s+)?tab\b/i.test(lower)) {
    return {
      reply: `Opening a new tab in ${settings.defaultBrowser}, sir.`,
      actions: [{ type: "open_website", args: { new_tab: true } }],
    };
  }

  // Open website or app
  const openSiteMatch = cleaned.match(/^open\s+([a-z0-9.-]+\.(?:com|ie|org|net|co\.uk|io|app|ai)(?:\/\S*)?)(?:\s+in\s+\w+)?$/i);
  if (openSiteMatch) {
    const url = openSiteMatch[1].trim();
    return {
      reply: `Opening ${url} in ${settings.defaultBrowser}, sir.`,
      actions: [{ type: "open_website", args: { url } }],
    };
  }

  const openAppMatch = cleaned.match(/^open\s+(spotify|vivaldi|notepad|discord|word|chrome|calculator|settings|devices|routines|bridge|command)$/i);
  if (openAppMatch) {
    const name = openAppMatch[1].trim();
    const lowName = name.toLowerCase();
    if (["devices", "routines", "bridge", "settings", "command"].includes(lowName)) {
      return {
        reply: `Switching to ${name}, sir.`,
        actions: [{ type: "switch_view", args: { view: lowName } }],
      };
    }
    return {
      reply: `Opening ${name}, sir.`,
      actions: [{ type: "open_app", args: { name } }],
    };
  }

  // Point / "where is ..." targeting reticle
  const whereMatch = lower.match(/\b(?:where\s+is|point\s+(?:to|at)|show\s+me|highlight)\s+(?:the\s+)?(plug|bulb|light|volume|spotify|music|mic|microphone|dictation|notes|power|lock|shutdown|bridge|routines|settings)\b/i);
  if (whereMatch) {
    const rawTarget = whereMatch[1].toLowerCase();
    const targetMap: Record<string, string> = {
      plug: "plug",
      bulb: "bulb",
      light: "bulb",
      volume: "volume",
      spotify: "spotify",
      music: "spotify",
      mic: "mic",
      microphone: "mic",
      dictation: "dictation",
      notes: "dictation",
      power: "power",
      lock: "power",
      shutdown: "power",
      bridge: "bridge",
      routines: "routines",
      settings: "settings",
    };
    const target = targetMap[rawTarget] || "plug";
    return {
      reply: `Right here, sir — highlighting ${rawTarget}.`,
      actions: [{ type: "point_ui_element", args: { target } }],
    };
  }

  // Note: avoid shadowing conversational questions about hardware
  if (/\b(?:status|check|tell|why|how|should)\b/i.test(lower)) {
    return null;
  }

  // Quick acknowledgement for gratitude/farewell
  if (/^(?:thanks|thank you|cheers|that'?s all|good job|nice one)$/i.test(lower)) {
    return {
      reply: hardware.spotifyPlaying
        ? "Always a pleasure, sir. Enjoy the music."
        : "Always a pleasure, sir.",
      actions: [],
    };
  }

  return null;
}

export function tryFastCommand(
  rawInput: string,
  settings: JarvisSettings,
  hardware: HardwareState,
  routines: Routine[]
): FastCommandResult | null {
  const normalized = normalizeTranscript(rawInput);
  if (!normalized) return null;

  const parts = splitMultiCommand(normalized);
  if (parts.length === 1) {
    return parseSingle(parts[0], settings, hardware, routines);
  }

  const allActions: HudAction[] = [];
  const replies: string[] = [];

  for (const part of parts) {
    const parsed = parseSingle(part, settings, hardware, routines);
    if (!parsed) {
      // If any chunk needs smart AI reasoning, defer the whole sentence to Gemini
      return null;
    }
    allActions.push(...parsed.actions);
    if (parsed.reply) replies.push(parsed.reply.replace(/,?\s*sir\.?$/i, ""));
  }

  if (allActions.length === 0) return null;
  return {
    reply: `${replies.join(". ")}, sir.`,
    actions: allActions,
  };
}
