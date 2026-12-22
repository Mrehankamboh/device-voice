import {
  assertFreeModel,
  FAILED_MESSAGE,
  GEMINI_STREAM_TIMEOUT_MS,
  GEMINI_TIMEOUT_MS,
  QUOTA_MESSAGE,
  TIMEOUT_MESSAGE,
  type FreeModel,
} from "./gemini.config";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface GeminiTurn {
  role: "user" | "model";
  text: string;
}

const sleepDefault = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function endpoint(model: FreeModel, stream: boolean): string {
  const method = stream ? "streamGenerateContent?alt=sse" : "generateContent";
  return `https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}`;
}

function body(system: string, contents: GeminiTurn[]) {
  return JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: contents.map((item) => ({ role: item.role, parts: [{ text: item.text }] })),
    generationConfig: { maxOutputTokens: 512, temperature: 0.4 },
  });
}

function textOf(payload: { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]; modelVersion?: string }, model: FreeModel): string {
  const version = payload.modelVersion?.toLowerCase().replace(/^models\//, "") ?? "";
  if (version && version !== model && !version.startsWith(`${model}-`)) {
    const blocked = ["carbon", "argon", "neon", "omni", "nano", "genie", "pro", "imagen", "veo"];
    if (blocked.some((word) => version.includes(word))) assertFreeModel(version);
  }
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const spoken = parts.filter((part) => part.thought !== true && part.text);
  const chosen = spoken.length ? spoken : parts.filter((part) => part.text);
  return chosen.map((part) => part.text ?? "").join("");
}

function quotaError(status: number, detail: string): boolean {
  return status === 429 || /resource_exhausted|quota|rate limit/i.test(detail);
}

export function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

async function call(
  model: FreeModel,
  apiKey: string,
  system: string,
  contents: GeminiTurn[],
  stream: boolean,
  fetchImpl: FetchLike,
  signal: AbortSignal,
): Promise<Response> {
  return fetchImpl(endpoint(model, stream), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: body(system, contents),
    signal,
  });
}

export async function completeGemini(input: {
  apiKey: string;
  model: string;
  system: string;
  contents: GeminiTurn[];
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  /** Called before each retry. Return false when the free-tier budget has no room, and no retry is sent. */
  beforeRetry?: () => boolean;
}): Promise<string> {
  const model = assertFreeModel(input.model);
  const fetchImpl = input.fetchImpl ?? fetch;
  const sleep = input.sleep ?? sleepDefault;
  const timeoutMs = input.timeoutMs ?? GEMINI_TIMEOUT_MS;
  let lastDetail = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0 && input.beforeRetry && !input.beforeRetry()) throw new Error(QUOTA_MESSAGE);
    let response: Response;
    let detail: string;
    try {
      response = await call(model, input.apiKey, input.system, input.contents, false, fetchImpl, AbortSignal.timeout(timeoutMs));
      detail = await response.text();
    } catch (error) {
      if (isTimeout(error)) throw new Error(TIMEOUT_MESSAGE);
      throw new Error(FAILED_MESSAGE);
    }
    if (response.ok) {
      const payload = JSON.parse(detail) as { modelVersion?: string; candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
      return textOf(payload, model).trim();
    }
    lastDetail = detail;
    if (quotaError(response.status, detail)) {
      if (attempt === 0 && response.status === 429 && !/daily|per day|quota exceeded/i.test(detail)) {
        await sleep(1000);
        continue;
      }
      throw new Error(QUOTA_MESSAGE);
    }
    if (response.status >= 500 && attempt < 2) {
      await sleep(400 * (attempt + 1));
      continue;
    }
    throw new Error(FAILED_MESSAGE);
  }
  if (quotaError(429, lastDetail)) throw new Error(QUOTA_MESSAGE);
  throw new Error(FAILED_MESSAGE);
}

export async function* streamGemini(input: {
  apiKey: string;
  model: string;
  system: string;
  contents: GeminiTurn[];
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): AsyncGenerator<string> {
  const model = assertFreeModel(input.model);
  const signal = AbortSignal.timeout(input.timeoutMs ?? GEMINI_STREAM_TIMEOUT_MS);
  let response: Response;
  try {
    response = await call(model, input.apiKey, input.system, input.contents, true, input.fetchImpl ?? fetch, signal);
  } catch (error) {
    throw new Error(isTimeout(error) ? TIMEOUT_MESSAGE : FAILED_MESSAGE);
  }
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    if (quotaError(response.status, detail)) throw new Error(QUOTA_MESSAGE);
    throw new Error(FAILED_MESSAGE);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  while (true) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (error) {
      throw new Error(isTimeout(error) || signal.aborted ? TIMEOUT_MESSAGE : FAILED_MESSAGE);
    }
    if (chunk.done) break;
    pending += decoder.decode(chunk.value, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      const text = textOf(JSON.parse(data) as { modelVersion?: string; candidates?: { content?: { parts?: { text?: string }[] } }[] }, model);
      if (text) yield text;
    }
  }
}
