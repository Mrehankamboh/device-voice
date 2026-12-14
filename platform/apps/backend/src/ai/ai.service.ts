import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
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
    const conversation = await this.open(userId, text, conversationId);
    const prepared = await this.prepare(userId, conversation.id, text);
    if (prepared.direct) return this.save(conversation.id, prepared.direct.text, prepared.direct.source, prepared.direct);
    const key = process.env.GEMINI_API_KEY?.trim() ?? "";
    try {
      const reply = await completeGemini({ apiKey: key, ...prepared.request });
      const tool = await this.tools.fromModel(userId, reply);
      if (tool) return this.save(conversation.id, tool.text, "command", tool);
      return this.save(conversation.id, reply || "I could not produce a reply.", "gemini");
    } catch (error) {
      const message = error instanceof Error ? error.message : QUOTA_MESSAGE;
      if (message === QUOTA_MESSAGE || message === PAID_MODEL_MESSAGE) return this.save(conversation.id, message, "unavailable");
      const fallback = await this.localFallback(prepared.request.system, prepared.request.contents);
      return this.save(conversation.id, fallback.text, fallback.source);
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
      for await (const chunk of streamGemini({ apiKey: key, ...prepared.request })) {
        reply += chunk;
        yield { type: "token", text: chunk };
      }
      const tool = await this.tools.fromModel(userId, reply);
      yield { type: "done", result: tool
        ? await this.save(conversation.id, tool.text, "command", tool)
        : await this.save(conversation.id, reply.trim() || "I could not produce a reply.", "gemini") };
    } catch (error) {
      const message = error instanceof Error ? error.message : QUOTA_MESSAGE;
      const fallback = message === QUOTA_MESSAGE || message === PAID_MODEL_MESSAGE
        ? { text: message, source: "unavailable" as const }
        : await this.localFallback(prepared.request.system, prepared.request.contents);
      yield { type: "done", result: await this.save(conversation.id, fallback.text, fallback.source) };
    }
  }

  private async prepare(userId: string, conversationId: string, text: string): Promise<
    { direct: Pick<TurnResult, "text" | "source" | "confirm" | "clientAction">; request?: never } | { direct?: never; request: Prepared & { apiKey?: string } }
  > {
    await this.prisma.message.create({ data: { role: "user", text, conversationId } });
    const tool = await this.tools.handle(userId, text);
    if (tool) return { direct: { text: tool.text, source: "command", confirm: tool.confirm, clientAction: tool.clientAction } };
    const [user, settings, memories, messages] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId } }),
      this.prisma.userSettings.findUnique({ where: { userId } }),
      this.prisma.userMemory.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 8 }),
      this.prisma.message.findMany({ where: { conversationId }, orderBy: { createdAt: "asc" }, take: 12 }),
    ]);
    let model = DEFAULT_MODEL;
    try {
      model = assertFreeModel(settings?.model || DEFAULT_MODEL);
    } catch {
      return { direct: { text: PAID_MODEL_MESSAGE, source: "unavailable" } };
    }
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      const fallback = await this.localFallback("You are a personal assistant. Keep replies short.", [{ role: "user", text: text.slice(0, 400) }]);
      return { direct: fallback };
    }
    const shaped = geminiRequest({
      share: Boolean(settings?.sharePrompts),
      name: user?.name || "",
      language: settings?.language || "en",
      memories: memories.map((item) => item.note),
      messages: messages.map((item) => ({ role: item.role, text: item.text })),
    });
    if ("blocked" in shaped) return { direct: { text: shaped.blocked, source: "unavailable" } };
    const request = { model, system: shaped.system, contents: shaped.contents };
    if (!this.limiter.take(model)) return { direct: { text: QUOTA_MESSAGE, source: "unavailable" } };
    return { request };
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
    await this.prisma.message.create({ data: { role: "assistant", text, conversationId } });
    return { conversationId, text, source, confirm: extra?.confirm, clientAction: extra?.clientAction };
  }

  private async open(userId: string, text: string, conversationId?: string) {
    if (conversationId) {
      const existing = await this.prisma.conversation.findFirst({ where: { id: conversationId, userId } });
      if (existing) return existing;
    }
    return this.prisma.conversation.create({ data: { userId, title: text.slice(0, 48) || "Conversation" } });
  }
}
