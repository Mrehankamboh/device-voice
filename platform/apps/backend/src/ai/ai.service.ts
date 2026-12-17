import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { toolFromModel } from "../tools/catalog";
import { publicInfo } from "../tools/public-info";
import { ToolsService, type ToolResult } from "../tools/tools.service";
import { completeGemini, streamGemini, type GeminiTurn } from "./gemini.client";
import {
  assertFreeModel,
  DEFAULT_MODEL,
  FreeTierLimiter,
  localAiUrl,
  MISSING_KEY_MESSAGE,
  PAID_MODEL_MESSAGE,
  QUOTA_MESSAGE,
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

interface Prepared {
  model: FreeModel;
  system: string;
  contents: GeminiTurn[];
}

@Injectable()
export class AiService {
  private readonly limiter = new FreeTierLimiter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: ToolsService,
  ) {}

  async turn(userId: string, text: string, conversationId?: string): Promise<TurnResult> {
    let savedId = conversationId || "";
    let pending = "";
    try {
      const conversation = await this.open(userId, text, conversationId);
      savedId = conversation.id;
      const prepared = await this.prepare(userId, conversation.id, text);
      if (prepared.direct) return await this.save(conversation.id, prepared.direct.text, prepared.direct.source, prepared.direct);
      const key = process.env.GEMINI_API_KEY?.trim() ?? "";
      try {
        const reply = await completeGemini({ apiKey: key, model: prepared.request.model, system: prepared.request.system, contents: prepared.request.contents });
        const spoken = await this.spoken(userId, reply, prepared.note, key, prepared.request);
        pending = spoken.text;
        try {
          return await this.save(conversation.id, spoken.text, spoken.source, spoken.extra);
        } catch {
          return { conversationId: conversation.id, text: spoken.text, source: spoken.source, confirm: spoken.extra?.confirm, clientAction: spoken.extra?.clientAction };
        }
      } catch (error) {
        if (pending) return { conversationId: conversation.id, text: pending, source: "gemini" };
        if (prepared.note) return { conversationId: conversation.id, text: prepared.note, source: "command" };
        const message = error instanceof Error ? error.message : QUOTA_MESSAGE;
        if (message === QUOTA_MESSAGE || message === PAID_MODEL_MESSAGE) return await this.save(conversation.id, message, "unavailable");
        const fallback = await this.localFallback(prepared.request.system, prepared.request.contents);
        if (fallback.source === "local") return await this.save(conversation.id, fallback.text, fallback.source);
        return await this.save(conversation.id, prepared.note || "Gemini could not answer on the free tier.", "unavailable");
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

  async *streamTurn(userId: string, text: string, conversationId?: string): AsyncGenerator<
    { type: "token"; text: string } | { type: "done"; result: TurnResult }
  > {
    const conversation = await this.open(userId, text, conversationId);
    const prepared = await this.prepare(userId, conversation.id, text);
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
      const spoken = await this.spoken(userId, reply, prepared.note, key, prepared.request);
      yield { type: "done", result: await this.save(conversation.id, spoken.text, spoken.source, spoken.extra) };
    } catch (error) {
      if (prepared.note) {
        yield { type: "done", result: await this.save(conversation.id, prepared.note, "command") };
        return;
      }
      const message = error instanceof Error ? error.message : QUOTA_MESSAGE;
      const fallback = message === QUOTA_MESSAGE || message === PAID_MODEL_MESSAGE
        ? { text: message, source: "unavailable" as const }
        : await this.localFallback(prepared.request.system, prepared.request.contents);
      yield { type: "done", result: await this.save(conversation.id, fallback.text, fallback.source) };
    }
  }

  private async spoken(
    userId: string,
    reply: string,
    note: string,
    key: string,
    request: Prepared,
  ): Promise<{ text: string; source: TurnResult["source"]; extra?: Pick<ToolResult, "confirm" | "clientAction"> }> {
    const tool = await this.tools.fromModel(userId, reply);
    if (tool) return { text: tool.text, source: "command", extra: tool };
    if (!toolFromModel(reply)) return { text: reply.trim() || note || "I could not produce a reply.", source: reply.trim() ? "gemini" : "command" };
    if (note) return { text: note, source: "command" };
    if (!this.limiter.take(request.model)) return { text: QUOTA_MESSAGE, source: "unavailable" };
    const again = await completeGemini({
      apiKey: key,
      model: request.model,
      system: `${request.system} Reply in plain sentences only. Never use JSON.`,
      contents: request.contents,
    });
    if (!toolFromModel(again) && again.trim()) return { text: again.trim(), source: "gemini" };
    return { text: "I could not answer that just now.", source: "unavailable" };
  }

  private async prepare(userId: string, conversationId: string, text: string): Promise<
    { direct: Pick<TurnResult, "text" | "source" | "confirm" | "clientAction">; request?: never; note?: never } | { direct?: never; request: Prepared; note: string }
  > {
    await this.prisma.message.create({ data: { role: "user", text, conversationId } });
    const tool = await this.tools.handle(userId, text);
    if (tool) return { direct: { text: tool.text, source: "command", confirm: tool.confirm, clientAction: tool.clientAction } };
    const [user, settings, memories, messages] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId } }),
      this.prisma.userSettings.findUnique({ where: { userId } }),
      this.prisma.userMemory.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 8 }),
      this.prisma.message.findMany({ where: { conversation: { userId } }, orderBy: { createdAt: "desc" }, take: 20 }),
    ]);
    let model = DEFAULT_MODEL;
    try {
      model = assertFreeModel(settings?.model || DEFAULT_MODEL);
    } catch {
      return { direct: { text: PAID_MODEL_MESSAGE, source: "unavailable" } };
    }
    const note = await publicInfo(text);
    if (note) return { direct: { text: note, source: "command" } };
    const recentMessages = messages.slice().reverse().map((item) => ({
      role: item.role === "assistant" ? "model" as const : "user" as const,
      text: item.text,
    }));
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      if (note) return { direct: { text: note, source: "command" } };
      const fallback = await this.localFallback("You are a personal assistant. Keep replies short. Continue from the earlier messages.", recentMessages);
      return { direct: fallback };
    }
    const shaped = geminiRequest({
      share: Boolean(settings?.sharePrompts),
      name: user?.name || "",
      language: settings?.language || "en",
      memories: memories.map((item) => item.note),
      messages: recentMessages,
      note,
    });
    if ("blocked" in shaped) return note ? { direct: { text: note, source: "command" } } : { direct: { text: shaped.blocked, source: "unavailable" } };
    if (!this.limiter.take(model)) return note ? { direct: { text: note, source: "command" } } : { direct: { text: QUOTA_MESSAGE, source: "unavailable" } };
    return { request: { model, system: shaped.system, contents: shaped.contents }, note };
  }

  private async localFallback(system: string, contents: GeminiTurn[]): Promise<{ text: string; source: "local" | "unavailable" }> {
    let url: URL | null;
    try {
      url = localAiUrl(process.env.LOCAL_AI_URL);
    } catch (error) {
      return { source: "unavailable", text: error instanceof Error ? error.message : MISSING_KEY_MESSAGE };
    }
    if (!url) return { source: "unavailable", text: MISSING_KEY_MESSAGE };
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: process.env.LOCAL_AI_MODEL || "local",
          prompt: `${system}\n${contents.map((item) => `${item.role}: ${item.text}`).join("\n")}`,
          stream: false,
        }),
      });
      if (!response.ok) return { source: "unavailable", text: "The local model on this computer did not answer." };
      const payload = await response.json() as { response?: string };
      return { source: "local", text: payload.response?.trim() || "The local model returned an empty reply." };
    } catch {
      return { source: "unavailable", text: "A local model is configured, but it is not running on this computer." };
    }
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
