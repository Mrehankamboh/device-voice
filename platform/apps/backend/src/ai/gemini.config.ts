// Free-tier text models confirmed on Google's pricing page, 14 Dec 2026.
// Live numbers for a project are shown in AI Studio. These caps are the conservative
// published free limits so this server stops before a paid tier is involved.
export const FREE_MODELS = {
  "gemini-3.5-flash-lite": { rpm: 10, rpd: 500 },
  "gemini-3.1-flash-lite": { rpm: 10, rpd: 500 },
  "gemini-3.8-flash": { rpm: 5, rpd: 20 },
  "gemini-3.6-flash": { rpm: 5, rpd: 20 },
  "gemini-4-hydrogen": { rpm: 5, rpd: 20 },
} as const;

export type FreeModel = keyof typeof FREE_MODELS;
export const DEFAULT_MODEL: FreeModel = "gemini-3.5-flash-lite";

const BLOCKED = ["carbon", "argon", "neon", "omni", "nano", "genie", "pro", "imagen", "veo"];

export const QUOTA_MESSAGE =
  "The free Gemini quota is used up for now. Try again after the daily reset at midnight Pacific time. This app will not switch to a paid model.";

export const MISSING_KEY_MESSAGE =
  "Gemini is not configured on the server. Add GEMINI_API_KEY to the backend environment. No paid service will be used.";

export const PAID_MODEL_MESSAGE = "That model is not on the free tier. This app will not call it.";

export const FAILED_MESSAGE = "Gemini could not answer on the free tier.";

export const TIMEOUT_MESSAGE = "Gemini took too long to answer. Try again in a moment.";

/** One full answer. */
export const GEMINI_TIMEOUT_MS = 20_000;
/** A streamed answer, from the request until the last token. */
export const GEMINI_STREAM_TIMEOUT_MS = 45_000;
/** The optional local model (Ollama and similar) can be slow on a laptop CPU. */
export const LOCAL_AI_TIMEOUT_MS = 30_000;

export const LOCAL_TIMEOUT_MESSAGE = "The local model on this computer took too long to answer.";

export function assertFreeModel(model: string): FreeModel {
  const id = model.trim();
  const lower = id.toLowerCase();
  if (BLOCKED.some((word) => lower.includes(word)) || !(id in FREE_MODELS)) {
    throw new Error(PAID_MODEL_MESSAGE);
  }
  return id as FreeModel;
}

export function pacificDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}

export class FreeTierLimiter {
  private stamps: number[] = [];
  private day = "";
  private dayCount = 0;

  take(model: FreeModel, now = new Date()): boolean {
    const limits = FREE_MODELS[model];
    const day = pacificDay(now);
    if (day !== this.day) {
      this.day = day;
      this.dayCount = 0;
    }
    const cutoff = now.getTime() - 60_000;
    this.stamps = this.stamps.filter((stamp) => stamp > cutoff);
    if (this.stamps.length >= limits.rpm || this.dayCount >= limits.rpd) return false;
    this.stamps.push(now.getTime());
    this.dayCount += 1;
    return true;
  }
}

export function localAiUrl(raw: string | undefined): URL | null {
  if (!raw?.trim()) return null;
  const url = new URL(raw);
  if (url.protocol !== "http:" || (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")) {
    throw new Error("Local AI fallback must stay on this computer.");
  }
  return url;
}
