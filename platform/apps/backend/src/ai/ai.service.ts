import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { toolFromModel } from "../tools/catalog";
import { explicitLookup, publicInfo } from "../tools/public-info";
import { ToolsService, type ToolContext, type ToolResult } from "../tools/tools.service";
import { completeGemini, isTimeout, streamGemini, type FetchLike, type GeminiTurn } from "./gemini.client";
import {
  assertFreeModel,
  DEFAULT_MODEL,
  FAILED_MESSAGE,
  FreeTierLimiter,
  LOCAL_AI_TIMEOUT_MS,
  LOCAL_TIMEOUT_MESSAGE,
  localAiUrl,
  MISSING_KEY_MESSAGE,
  PAID_MODEL_MESSAGE,
  QUOTA_MESSAGE,
  TIMEOUT_MESSAGE,
  type FreeModel,
} from "./gemini.config";
import { geminiRequest } from "./privacy";

export interface TurnResult {
  conversationId: string;
  text: string;
  source: "command" | "gemini" | "local" | "unavailable";
  confirm?: ToolResult["confirm"];
  clientAction?: ToolResult["clientAction"];
}

/** Who is asking, so a "yes" only confirms an action proposed to the same device. */
export type TurnOptions = ToolContext;

interface Prepared {
  model: FreeModel;
  system: string;
  contents: GeminiTurn[];
}

/** How many earlier messages of the current conversation are read for context. */
export const HISTORY_TAKE = 20;

/** Asks the optional local model (such as Ollama on 127.0.0.1). Never throws. */
export async function askLocalModel(
  url: URL,
  model: string,
  system: string,
  contents: GeminiTurn[],
  fetchImpl: FetchLike = fetch,
  timeoutMs = LOCAL_AI_TIMEOUT_MS,
): Promise<{ text: string; source: "local" | "unavailable" }> {
  try {
    const response = await fetchImpl(url.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        prompt: `${system}\n${contents.map((item) => `${item.role}: ${item.text}`).join("\n")}`,
        stream: false,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return { source: "unavailable", text: "The local model on this computer did not answer." };
    const payload = await response.json() as { response?: string };
    return { source: "local", text: payload.response?.trim() || "The local model returned an empty reply." };
  } catch (error) {
    if (isTimeout(error)) return { source: "unavailable", text: LOCAL_TIMEOUT_MESSAGE };
    return { source: "unavailable", text: "A local model is configured, but it is not running on this computer." };
  }
}

/** The sentence shown when Gemini failed and no local model answered either. */
function failureText(message: string): string {
  return message === TIMEOUT_MESSAGE ? TIMEOUT_MESSAGE : FAILED_MESSAGE;
}

@Injectable()
export class AiService {
  private readonly limiter = new FreeTierLimiter();
  /** Public lookups (DuckDuckGo, Wikipedia, BBC, wttr.in). Replaced in tests. */
  lookup: (text: string) => Promise<string> = (text) => publicInfo(text);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: ToolsService,
  ) {}

  async turn(userId: string, text: string, conversationId?: string, options: TurnOptions = {}): Promise<TurnResult> {
    let savedId = conversationId || "";
    let pending = "";
    try {
      const conversation = await this.open(userId, text, conversationId);
      savedId = conversation.id;
      const prepared = await this.prepare(userId, conversation.id, text, options);
      if (prepared.direct) return await this.save(conversation.id, prepared.direct.text, prepared.direct.source, prepared.direct);
      const key = process.env.GEMINI_API_KEY?.trim() ?? "";
      try {
        const reply = await completeGemini({ ...this.geminiInput(key, prepared.request) });
        const spoken = await this.spoken(userId, reply, key, prepared.request, options);
        pending = spoken.text;
        try {
          return await this.save(conversation.id, spoken.text, spoken.source, spoken.extra);
        } catch {
          return { conversationId: conversation.id, text: spoken.text, source: spoken.source, confirm: spoken.extra?.confirm, clientAction: spoken.extra?.clientAction };
        }
      } catch (error) {
        if (pending) return { conversationId: conversation.id, text: pending, source: "gemini" };
        const message = error instanceof Error ? error.message : FAILED_MESSAGE;
        if (message === QUOTA_MESSAGE || message === PAID_MODEL_MESSAGE) return await this.save(conversation.id, message, "unavailable");
        const fallback = await this.localFallback(prepared.request.system, prepared.request.contents);
        if (fallback.source === "local") return await this.save(conversation.id, fallback.text, fallback.source);
        return await this.save(conversation.id, failureText(message), "unavailable");
      }
    } catch {
      if (pending) return { conversationId: savedId, text: pending, source: "gemini" };
      const message = "The assistant could not save that reply.";
      if (savedId) {
        try {
          return await this.save(savedId, message, "unavailable");
        } catch {
          /* the sentence below is still returned */
        }
      }
      return { conversationId: savedId, text: message, source: "unavailable" };
    }
  }

  async *streamTurn(userId: string, text: string, conversationId?: string, options: TurnOptions = {}): AsyncGenerator<
    { type: "token"; text: string } | { type: "done"; result: TurnResult }
  > {
    const conversation = await this.open(userId, text, conversationId);
    const prepared = await this.prepare(userId, conversation.id, text, options);
    if (prepared.direct) {
      yield { type: "done", result: await this.save(conversation.id, prepared.direct.text, prepared.direct.source, prepared.direct) };
      return;
    }
    const key = process.env.GEMINI_API_KEY?.trim() ?? "";
    let reply = "";
    try {
      for await (const chunk of streamGemini({ apiKey: key, model: prepared.request.model, system: prepared.request.system, contents: prepared.request.contents })) {
        reply += chunk;
        if (!reply.trim().startsWith("{")) yield { type: "token", text: chunk };
      }
      const spoken = await this.spoken(userId, reply, key, prepared.request, options);
      yield { type: "done", result: await this.save(conversation.id, spoken.text, spoken.source, spoken.extra) };
    } catch (error) {
      const message = error instanceof Error ? error.message : FAILED_MESSAGE;
      if (message === QUOTA_MESSAGE || message === PAID_MODEL_MESSAGE) {
        yield { type: "done", result: await this.save(conversation.id, message, "unavailable") };
        return;
      }
      const fallback = await this.localFallback(prepared.request.system, prepared.request.contents);
      const result = fallback.source === "local" ? fallback : { text: failureText(message), source: "unavailable" as const };
      yield { type: "done", result: await this.save(conversation.id, result.text, result.source) };
    }
  }

  private geminiInput(key: string, request: Prepared) {
    return {
      apiKey: key,
      model: request.model,
      system: request.system,
      contents: request.contents,
      // Every retry is a real request against the free-tier budget, so it is counted too.
      beforeRetry: () => this.limiter.take(request.model),
    };
  }

  private async spoken(
    userId: string,
    reply: string,
    key: string,
    request: Prepared,
    options: TurnOptions,
  ): Promise<{ text: string; source: TurnResult["source"]; extra?: Pick<ToolResult, "confirm" | "clientAction"> }> {
    const tool = await this.tools.fromModel(userId, reply, options);
    if (tool) return { text: tool.text, source: "command", extra: tool };
    if (!toolFromModel(reply)) return { text: reply.trim() || "I could not produce a reply.", source: reply.trim() ? "gemini" : "unavailable" };
    if (!this.limiter.take(request.model)) return { text: QUOTA_MESSAGE, source: "unavailable" };
    const again = await completeGemini({
      ...this.geminiInput(key, request),
      system: `${request.system} Reply in plain sentences only. Never use JSON.`,
    });
    if (!toolFromModel(again) && again.trim()) return { text: again.trim(), source: "gemini" };
    return { text: "I could not answer that just now.", source: "unavailable" };
  }

  private async prepare(userId: string, conversationId: string, text: string, options: TurnOptions): Promise<
    { direct: Pick<TurnResult, "text" | "source" | "confirm" | "clientAction">; request?: never } | { direct?: never; request: Prepared }
  > {
    await this.prisma.message.create({ data: { role: "user", text, conversationId } });
    const tool = await this.tools.handle(userId, text, new Date(), options);
    if (tool) return { direct: { text: tool.text, source: "command", confirm: tool.confirm, clientAction: tool.clientAction } };
    const [user, settings, memories, messages] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId } }),
      this.prisma.userSettings.findUnique({ where: { userId } }),
      this.prisma.userMemory.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 8 }),
      // Only this conversation. A brand-new conversation holds just the message saved above.
      this.prisma.message.findMany({ where: { conversationId }, orderBy: { createdAt: "desc" }, take: HISTORY_TAKE }),
    ]);
    let model = DEFAULT_MODEL;
    try {
      model = assertFreeModel(settings?.model || DEFAULT_MODEL);
    } catch {
      return { direct: { text: PAID_MODEL_MESSAGE, source: "unavailable" } };
    }
    const share = Boolean(settings?.sharePrompts);
    // With sharing off, a free-form question never leaves this computer. Only a lookup the user asked for
    // by name ("look up …", weather, news) reaches a public site. FREE_TIER_NOTICE says exactly this.
    if (share || explicitLookup(text)) {
      const note = await this.lookup(text);
      if (note) return { direct: { text: note, source: "command" } };
    }
    const recentMessages = messages.slice().reverse().map((item) => ({
      role: item.role === "assistant" ? "model" as const : "user" as const,
      text: item.text,
    }));
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      const fallback = await this.localFallback("You are a personal assistant. Keep replies short. Continue from the earlier messages.", recentMessages);
      return { direct: fallback };
    }
    const shaped = geminiRequest({
      share,
      name: user?.name || "",
      language: settings?.language || "en",
      memories: memories.map((item) => item.note),
      messages: recentMessages,
    });
    if ("blocked" in shaped) return { direct: { text: shaped.blocked, source: "unavailable" } };
    if (!this.limiter.take(model)) return { direct: { text: QUOTA_MESSAGE, source: "unavailable" } };
    return { request: { model, system: shaped.system, contents: shaped.contents } };
  }

  private async localFallback(system: string, contents: GeminiTurn[]): Promise<{ text: string; source: "local" | "unavailable" }> {
    let url: URL | null;
    try {
      url = localAiUrl(process.env.LOCAL_AI_URL);
    } catch (error) {
      return { source: "unavailable", text: error instanceof Error ? error.message : MISSING_KEY_MESSAGE };
    }
    if (!url) return { source: "unavailable", text: MISSING_KEY_MESSAGE };
    return askLocalModel(url, process.env.LOCAL_AI_MODEL || "local", system, contents);
  }

  private async save(conversationId: string, text: string, source: TurnResult["source"], extra?: Pick<ToolResult, "confirm" | "clientAction">): Promise<TurnResult> {
    const clean = text.replace(/\u0000/g, "").replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "").replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "").slice(0, 4000);
    await this.prisma.message.create({ data: { role: "assistant", text: clean || "I could not produce a reply.", conversationId } });
    return { conversationId, text: clean || "I could not produce a reply.", source, confirm: extra?.confirm, clientAction: extra?.clientAction };
  }

  private async open(userId: string, text: string, conversationId?: string) {
    if (conversationId) {
      const existing = await this.prisma.conversation.findFirst({ where: { id: conversationId, userId } });
      if (existing) return existing;
    }
    return this.prisma.conversation.create({ data: { userId, title: text.slice(0, 48) || "Conversation" } });
  }
}
