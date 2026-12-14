export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export class UpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpstreamError";
  }
}

export type ToolCall = { name: string; arguments: string };

export type PlannerMessage = {
  content?: string | null;
  tool_calls?: { function: { name: string; arguments: string } }[];
};

export type ChatResult = { text: string; message: PlannerMessage };

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

const REDIRECT = new Set([301, 302, 303, 307, 308]);

export function assertHttpsBase(apiBase: string): string {
  let url: URL;
  try {
    url = new URL(apiBase);
  } catch {
    throw new ConfigError("LLM base URL must be https");
  }
  if (url.protocol !== "https:") throw new ConfigError("LLM base URL must be https");
  if (url.username || url.password) throw new ConfigError("LLM base URL must not include credentials");
  return apiBase.replace(/\/$/, "");
}

function endpointFor(apiBase: string): string {
  return `${assertHttpsBase(apiBase)}/chat/completions`;
}

export async function chatComplete(opts: {
  apiKey?: string;
  apiBase: string;
  model: string;
  messages: { role: string; content: string }[];
  tools?: unknown[];
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  onDelta?: (delta: string) => void;
}): Promise<ChatResult> {
  if (!opts.apiKey) throw new ConfigError("missing_key");
  if (!opts.model) throw new ConfigError("missing_model");
  const endpoint = endpointFor(opts.apiBase);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 30_000);
  const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
  const init: RequestInit = {
    method: "POST",
    redirect: "manual",
    signal,
    headers: {
      Authorization: `Bearer ${opts.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      tools: opts.tools,
      stream: true,
    }),
  };

  let response = await fetchImpl(endpoint, init);
  if (REDIRECT.has(response.status)) {
    const location = response.headers.get("location");
    if (!location) throw new UpstreamError("redirect host rejected");
    const next = new URL(location, endpoint);
    if (next.host !== new URL(endpoint).host) throw new UpstreamError("redirect host rejected");
    response = await fetchImpl(next.toString(), { ...init, redirect: "manual" });
    if (REDIRECT.has(response.status)) throw new UpstreamError("redirect host rejected");
  }
  if (!response.ok) throw new UpstreamError("upstream");
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("text/event-stream") && response.body) return readSse(response, opts.onDelta);
  const json = (await response.json()) as { choices?: { message?: PlannerMessage }[] };
  const message = json.choices?.[0]?.message ?? {};
  const text = message.content ?? "";
  if (text) opts.onDelta?.(text);
  return { text, message };
}

async function readSse(response: Response, onDelta?: (delta: string) => void): Promise<ChatResult> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  const calls = new Map<number, { name: string; arguments: string }>();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      const json = JSON.parse(data) as {
        choices?: { delta?: { content?: string; tool_calls?: { index: number; function?: { name?: string; arguments?: string } }[] } }[];
      };
      const delta = json.choices?.[0]?.delta;
      if (delta?.content) {
        text += delta.content;
        onDelta?.(delta.content);
      }
      for (const call of delta?.tool_calls ?? []) {
        const current = calls.get(call.index) ?? { name: "", arguments: "" };
        if (call.function?.name) current.name += call.function.name;
        if (call.function?.arguments) current.arguments += call.function.arguments;
        calls.set(call.index, current);
      }
    }
  }
  const toolCalls = [...calls.values()].filter((call) => call.name);
  return {
    text,
    message: {
      content: text,
      tool_calls: toolCalls.length ? toolCalls.map((call) => ({ function: call })) : undefined,
    },
  };
}
