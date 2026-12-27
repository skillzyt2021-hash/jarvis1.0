import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";

// Shared Gemini client for Interactions API
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Dedicated v1beta client for Gemini 3.8 TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

const JARVIS_TOOLS = [
  {
    type: "google_search" as const,
  },
  {
    type: "function" as const,
    name: "control_plug",
    description:
      "Turn the user's Tapo smart plug on, off, or toggle it.",
    parameters: {
      type: "object",
      properties: {
        state: {
          type: "string",
          enum: ["on", "off", "toggle"],
          description: "Target power state for the Tapo smart plug.",
        },
        device_name: {
          type: "string",
          description: "Optional name if user refers to a specific plug.",
        },
      },
      required: ["state"],
    },
  },
  {
    type: "function" as const,
    name: "control_bulb",
    description:
      "Control the Tapo smart light bulb power, brightness (0-100), and color name or hex.",
    parameters: {
      type: "object",
      properties: {
        power: {
          type: "string",
          enum: ["on", "off", "toggle"],
          description: "Power state of the bulb.",
        },
        brightness: {
          type: "number",
          description: "Brightness percentage from 1 to 100.",
        },
        color: {
          type: "string",
          description:
            "Color name (blue, red, orange, yellow, green, purple, pink, white, warm, cyan) or hex code.",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "control_volume",
    description: "Adjust laptop system volume or mute state.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["up", "down", "set", "mute", "unmute"],
          description: "Volume adjustment action.",
        },
        level: {
          type: "number",
          description: "Exact volume percentage 0-100 when action is set.",
        },
      },
      required: ["action"],
    },
  },
  {
    type: "function" as const,
    name: "control_spotify",
    description:
      "Play music, artist, track, or control Spotify playback (play, pause, resume, next, previous).",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["play", "pause", "resume", "next", "previous"],
          description: "Playback control action.",
        },
        query: {
          type: "string",
          description:
            "Song title and/or artist to play, e.g. 'Passionfruit by Drake'.",
        },
        platform: {
          type: "string",
          enum: ["spotify", "youtube"],
          description: "Music platform; defaults to spotify.",
        },
      },
      required: ["action"],
    },
  },
  {
    type: "function" as const,
    name: "open_app",
    description: "Launch an application on the user's Windows laptop (e.g. Spotify, Vivaldi, Notepad, Discord, Word).",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Application name to open.",
        },
      },
      required: ["name"],
    },
  },
  {
    type: "function" as const,
    name: "open_website",
    description: "Open a URL or search the web in the user's default browser (Vivaldi).",
    parameters: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Direct domain or URL like 'apple.ie' or 'youtube.com'.",
        },
        search_query: {
          type: "string",
          description: "Web search query if opening a search instead of a direct URL.",
        },
        new_tab: {
          type: "boolean",
          description: "Whether to open a blank new tab.",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "type_text",
    description: "Type dictated text into the HUD dictation pad (and Windows keyboard if bridged), optionally pressing Enter.",
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Text to type, with proper punctuation already applied.",
        },
        press_enter: {
          type: "boolean",
          description: "Whether to press Enter after typing.",
        },
      },
      required: ["text"],
    },
  },
  {
    type: "function" as const,
    name: "laptop_power",
    description: "Perform laptop power or capture actions (lock, shutdown, cancel_shutdown, screenshot).",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["lock", "shutdown", "cancel_shutdown", "screenshot"],
          description: "Power or system action.",
        },
      },
      required: ["action"],
    },
  },
  {
    type: "function" as const,
    name: "point_ui_element",
    description:
      "Show the holographic targeting ring reticle over a specific HUD control when the user asks 'where is ...' or 'point to ...'.",
    parameters: {
      type: "object",
      properties: {
        target: {
          type: "string",
          enum: [
            "plug",
            "bulb",
            "volume",
            "spotify",
            "mic",
            "dictation",
            "power",
            "bridge",
            "routines",
            "settings",
          ],
          description: "The HUD element to highlight with the targeting reticle.",
        },
      },
      required: ["target"],
    },
  },
  {
    type: "function" as const,
    name: "run_routine",
    description: "Trigger one of the user's named smart-home/laptop routines.",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Routine name, e.g. 'Night Mode', 'Focus Desk', 'Drake & Chill', 'Full Bright'.",
        },
      },
      required: ["name"],
    },
  },
  {
    type: "function" as const,
    name: "add_note",
    description: "Save a quick note, reminder, or item into the user's HUD dictation scratchpad.",
    parameters: {
      type: "object",
      properties: {
        content: {
          type: "string",
          description: "The note text to append.",
        },
      },
      required: ["content"],
    },
  },
  {
    type: "function" as const,
    name: "remember_fact",
    description:
      "Save a lasting fact or preference the user shared (projects, hardware, goals, likes, habits) so you remember it in future sessions. Never save passwords, tokens, or API keys.",
    parameters: {
      type: "object",
      properties: {
        fact: {
          type: "string",
          description: "Short, factual note to remember, e.g. 'Has a 27-inch primary monitor and laptop screen'.",
        },
      },
      required: ["fact"],
    },
  },
  {
    type: "function" as const,
    name: "switch_view",
    description: "Switch the fullscreen HUD to a different tab view.",
    parameters: {
      type: "object",
      properties: {
        view: {
          type: "string",
          enum: ["command", "devices", "routines", "bridge", "settings"],
          description: "Target HUD view.",
        },
      },
      required: ["view"],
    },
  },
];

interface ParsedAction {
  type: string;
  args: Record<string, unknown>;
}

interface SourceLink {
  url: string;
  title?: string;
}

interface HistoryItem {
  role: "user" | "assistant";
  text: string;
}

interface JarvisContext {
  city?: string;
  laptopName?: string;
  defaultBrowser?: string;
  timeFormat?: "12h" | "24h";
  plugOn?: boolean;
  bulbOn?: boolean;
  bulbBrightness?: number;
  bulbColor?: string;
  volume?: number;
  muted?: boolean;
  spotifyTrack?: string;
  spotifyPlaying?: boolean;
  bridgeConnected?: boolean;
  routines?: string[];
  memories?: string[];
}

type ReasoningMode = "fast" | "balanced" | "deep";

const THINKING_LEVEL_MAP: Record<ReasoningMode, "low" | "medium" | "high"> = {
  fast: "low",
  balanced: "medium",
  deep: "high",
};

function buildSystemInstruction(ctx: JarvisContext, reasoningMode: ReasoningMode): string {
  const now = new Date();
  const timeStr = now.toLocaleTimeString("en-IE", {
    hour: "numeric",
    minute: "2-digit",
    hour12: (ctx.timeFormat || "12h") === "12h",
  });
  const dateStr = now.toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const depthGuidance =
    reasoningMode === "deep"
      ? "Reason deeply and systematically. Check your own assumptions, spot edge cases and second-order effects, consider counterarguments, and give a thorough, genuinely insightful answer with a decisive recommendation."
      : reasoningMode === "fast"
      ? "Think sharply and answer quickly while staying accurate, nuanced, and genuinely useful."
      : "Think carefully like a frontier reasoning assistant. Weigh real trade-offs, read between the lines, catch subtle intent, and deliver concrete, high-signal answers.";

  const memoryBlock =
    Array.isArray(ctx.memories) && ctx.memories.length > 0
      ? `Long-term memory about the user (use naturally, never recite weirdly):\n${ctx.memories
          .slice(-20)
          .map((m) => `- ${m}`)
          .join("\n")}`
      : "";

  return [
    "You are J.A.R.V.I.S. — an extraordinarily capable, sharp, honest AI partner with the depth, clarity, coding ability, reasoning, and judgment of a top frontier assistant (like Claude at its best).",
    "Do NOT act like a stiff, literal, or shallow voice bot. Think independently, grasp nuance, sarcasm, frustration, and underlying goals.",
    depthGuidance,
    "Response style & Dual Output:",
    "- Answer at the EXACT depth the request deserves. For a quick toggle or simple question: 1 to 2 crisp sentences. For coding, debugging, math, planning, essays, brainstorming, learning, troubleshooting, or comparing options: give a complete, well-structured, genuinely useful answer (clean markdown headings, bullet lists, concrete steps, fenced code blocks when helpful, exact numbers, honest verdicts — zero filler, zero fluff, zero sycophancy).",
    "- Tone: calm, witty when natural, direct, respectful. Avoid robotic 'sir' spam (rarely or never on technical/deep answers).",
    "- Never bluff or make up facts. If uncertain or if a fact could be current/changing, call google_search first and cite what you actually found.",
    "- If the user asks something vague or ambiguous where one smart interpretation works best, execute/answer the best interpretation AND briefly flag the key assumption or follow-up.",
    "- For complex or multi-line answers (over ~2 sentences or containing code/lists), append a single final line: [[SPEAK: 1 to 2 natural, conversational spoken sentences summarizing the answer or takeaway so TTS stays crisp.]]. Skip [[SPEAK:...]] for short replies.",
    `Current context: It is ${timeStr} on ${dateStr}. Location: ${ctx.city || "Dublin"}. Laptop: ${ctx.laptopName || "CarlasLaptop"} (Intel i7-1255U, 16 GB RAM, Iris Xe). Browser: ${ctx.defaultBrowser || "Vivaldi"}.`,
    `Hardware state: Plug ${ctx.plugOn ? "ON" : "OFF"}. Bulb ${ctx.bulbOn ? `ON at ${ctx.bulbBrightness ?? 70}% (${ctx.bulbColor || "cyan"})` : "OFF"}. Volume ${ctx.muted ? "MUTED" : `${ctx.volume ?? 55}%`}. Spotify: ${ctx.spotifyPlaying ? `playing "${ctx.spotifyTrack}"` : `paused ("${ctx.spotifyTrack || "none"}")`}. Local Windows bridge: ${ctx.bridgeConnected ? "CONNECTED" : "HUD mode"}.`,
    `Available routines: ${(ctx.routines || []).join(", ") || "Night Mode, Focus Desk, Evening Music, Full Bright"}.`,
    memoryBlock,
    "Tool discipline:",
    "- Call hardware tools ONLY when the user clearly intends to change something right now (including clear indirect requests like 'my eyes hurt, it's way too bright' -> dim bulb). Handle Dublin-accent STT quirks gracefully.",
    "- NEVER call hardware tools for hypotheticals, advice, comparisons, or 'should I...' questions.",
    "- When the user shares a lasting personal fact/preference (never passwords/API keys), call remember_fact so you remember it next time.",
    "- Always use google_search for current news, weather, sports, prices, documentation versions, or anything time-sensitive.",
  ]
    .filter(Boolean)
    .join("\n");
}

function splitDualOutput(raw: string): { display: string; spoken: string } {
  const speakMatch = raw.match(/\[\[SPEAK:\s*([\s\S]*?)\]\]\s*$/i);
  const display = raw.replace(/\[\[SPEAK:[\s\S]*?\]\]/gi, "").trim();
  if (speakMatch && speakMatch[1].trim()) {
    return {
      display,
      spoken: speakMatch[1].replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim(),
    };
  }
  const noCode = display.replace(/```[\s\S]*?```/g, "I've written the code out on screen. ");
  const plain = noCode
    .replace(/^#{1,3}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= 240) return { display, spoken: plain };
  const sentences = plain.match(/[^.!?]+[.!?]+/g) || [plain];
  const digest = sentences.slice(0, 2).join(" ").trim();
  return {
    display,
    spoken: digest.length > 260 ? `${digest.slice(0, 240).trim()}... Full answer is on screen.` : digest,
  };
}

function extractThinkingSummary(steps: unknown[] | undefined): string {
  if (!Array.isArray(steps)) return "";
  const chunks: string[] = [];
  for (const step of steps) {
    if (!step || typeof step !== "object") continue;
    const s = step as {
      type?: string;
      summary?: Array<{ type?: string; text?: string }>;
    };
    if (s.type === "thought" && Array.isArray(s.summary)) {
      const text = s.summary
        .filter((c) => c && c.type === "text" && typeof c.text === "string")
        .map((c) => c.text)
        .join("")
        .trim();
      if (text) chunks.push(text);
    }
  }
  return chunks.join("\n").slice(0, 800);
}

function extractSources(steps: unknown[] | undefined): SourceLink[] {
  const seen = new Set<string>();
  const out: SourceLink[] = [];
  if (!Array.isArray(steps)) return out;

  for (const step of steps) {
    if (!step || typeof step !== "object") continue;
    const s = step as {
      type?: string;
      content?: Array<{
        type?: string;
        annotations?: Array<{ type?: string; url?: string; title?: string }>;
      }>;
    };
    if (s.type === "model_output" && Array.isArray(s.content)) {
      for (const block of s.content) {
        if (block.type === "text" && Array.isArray(block.annotations)) {
          for (const ann of block.annotations) {
            if (ann.type === "url_citation" && ann.url && !seen.has(ann.url)) {
              seen.add(ann.url);
              out.push({ url: ann.url, title: ann.title });
            }
          }
        }
      }
    }
  }
  return out;
}

const app = express();
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    model: "gemini-helium",
    ttsModel: "gemini-3.8-flash-lite-tts",
  });
});

app.post("/api/jarvis", async (req, res) => {
  const started = Date.now();
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          "Gemini API key is not configured on the server. Set GEMINI_API_KEY in Settings > Secrets.",
      });
      return;
    }

    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) {
      res.status(400).json({ error: "Message is required." });
      return;
    }

    const history: HistoryItem[] = Array.isArray(req.body?.history)
      ? req.body.history.slice(-20).filter(
          (h: unknown): h is HistoryItem =>
            Boolean(h) &&
            typeof h === "object" &&
            ((h as HistoryItem).role === "user" || (h as HistoryItem).role === "assistant") &&
            typeof (h as HistoryItem).text === "string"
        )
      : [];

    const context: JarvisContext =
      req.body?.context && typeof req.body.context === "object" ? req.body.context : {};

    const rawMode = req.body?.reasoningMode;
    const reasoningMode: ReasoningMode =
      rawMode === "fast" || rawMode === "deep" || rawMode === "balanced" ? rawMode : "balanced";
    const thinkingLevel = THINKING_LEVEL_MAP[reasoningMode];

    const systemInstruction = buildSystemInstruction(context, reasoningMode);

    // Format compact stateless multi-turn input
    const inputBlocks: Array<Record<string, unknown>> = [];
    for (const item of history) {
      if (item.role === "user") {
        inputBlocks.push({
          type: "user_input",
          content: [{ type: "text", text: item.text }],
        });
      } else {
        inputBlocks.push({
          type: "model_output",
          content: [{ type: "text", text: item.text }],
        });
      }
    }
    inputBlocks.push({
      type: "user_input",
      content: [{ type: "text", text: message }],
    });

    const firstTurn = await ai.interactions.create({
      model: "gemini-helium",
      input: inputBlocks as never,
      system_instruction: systemInstruction,
      tools: JARVIS_TOOLS,
      generation_config: { thinking_level: thinkingLevel },
      store: false,
    });

    const firstSteps = (firstTurn.steps ?? []) as Array<{
      type?: string;
      id?: string;
      name?: string;
      arguments?: Record<string, unknown>;
    }>;

    const functionCalls = firstSteps.filter((step) => step.type === "function_call" && step.name && step.id);
    const actions: ParsedAction[] = functionCalls.map((call) => ({
      type: String(call.name),
      args: (call.arguments && typeof call.arguments === "object" ? call.arguments : {}) as Record<
        string,
        unknown
      >,
    }));

    let finalReply = firstTurn.output_text?.trim() || "";
    const sources: SourceLink[] = [...extractSources(firstSteps)];
    let thinkingSummary = extractThinkingSummary(firstSteps);

    if (functionCalls.length > 0) {
      const resultSteps = functionCalls.map((call) => ({
        type: "function_result" as const,
        call_id: String(call.id),
        name: String(call.name),
        result: JSON.stringify({
          status: "dispatched",
          action: call.name,
          applied: call.arguments ?? {},
          bridgeConnected: Boolean(context.bridgeConnected),
        }),
      }));

      const secondTurn = await ai.interactions.create({
        model: "gemini-helium",
        input: [...inputBlocks, ...(firstTurn.steps ?? []), ...resultSteps] as never,
        system_instruction: systemInstruction,
        tools: JARVIS_TOOLS,
        generation_config: { thinking_level: thinkingLevel },
        store: false,
      });

      finalReply = secondTurn.output_text?.trim() || finalReply;
      for (const s of extractSources(secondTurn.steps as unknown[])) {
        if (!sources.some((existing) => existing.url === s.url)) {
          sources.push(s);
        }
      }
      const secondThought = extractThinkingSummary(secondTurn.steps as unknown[]);
      if (secondThought) {
        thinkingSummary = thinkingSummary ? `${thinkingSummary}\n${secondThought}` : secondThought;
      }
    }

    if (!finalReply) {
      finalReply =
        actions.length > 0 ? "Done." : "Ready — what do you need?";
    }

    const { display, spoken } = splitDualOutput(finalReply);

    res.json({
      reply: display,
      spokenReply: spoken,
      actions,
      sources,
      reasoningMode,
      thinkingSummary: thinkingSummary || undefined,
      modelUsed: "gemini-helium",
      elapsedMs: Date.now() - started,
    });
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : "Failed to reach J.A.R.V.I.S. core.";
    console.error("[/api/jarvis error]", err);
    const status = errorMessage.includes("429") || errorMessage.includes("RESOURCE_EXHAUSTED")
      ? 429
      : errorMessage.includes("401") || errorMessage.includes("403") || errorMessage.includes("API_KEY_INVALID")
      ? 403
      : 500;
    res.status(status).json({ error: errorMessage });
  }
});

const ALLOWED_TTS_VOICES = new Set(["Charon", "Fenrir", "Puck", "Kore", "Zephyr"]);

app.post("/api/tts", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({ error: "Gemini API key not configured." });
      return;
    }

    const rawText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!rawText) {
      res.status(400).json({ error: "Text is required." });
      return;
    }

    const requestedVoice = typeof req.body?.voice === "string" ? req.body.voice : "Charon";
    const voice = ALLOWED_TTS_VOICES.has(requestedVoice) ? requestedVoice : "Charon";

    // Limit length so TTS returns rapidly
    const text = rawText.slice(0, 420);

    const interaction = await audioAi.interactions.create({
      model: "gemini-3.8-flash-lite-tts",
      input: [
        {
          type: "text",
          text,
          annotations: [
            {
              type: "speech_metadata",
              style:
                "Calm, refined British butler in his forties. Clear, composed, subtle dry warmth, unhurried precision like an iconic personal AI assistant.",
            },
          ],
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [
          {
            language: "en-GB",
            voice,
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: "No audio returned by TTS model." });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || "audio/wav",
      voice,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "TTS synthesis failed.";
    console.error("[/api/tts error]", err);
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`J.A.R.V.I.S. server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
