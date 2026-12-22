import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { pageArgs, type PageQuery } from "../common/pagination";
import {
  appNeedsConfirm,
  containsSecret,
  detectIntent,
  languageFromText,
  languageOf,
  MODEL_CONFIRM_TOOLS,
  phrase,
  TOOLS,
  toolFromModel,
  urlNeedsConfirm,
  validateArgs,
  type Language,
  type ToolCall,
} from "./catalog";
import { resetSearchClock, searchWeb } from "./search";
import { readWeather } from "./weather";

export interface ToolResult {
  text: string;
  source: "command";
  confirm?: { id: string; label: string };
  clientAction?: { type: "open-app"; name: string } | { type: "open-url"; url: string };
}

/** Where a turn came from. */
export interface ToolContext {
  /** The device's sign-in session (or socket). A bare "yes" only confirms an action proposed to the same channel. */
  channel?: string;
  /** The confirm.id the client was shown. When present it must match exactly. */
  confirmId?: string;
}

interface Pending {
  id: string;
  userId: string;
  channel: string;
  tool: string;
  args: Record<string, string>;
  created: number;
  expires: number;
}

/** A confirm id is accepted for this long. */
export const CONFIRM_ID_MS = 5 * 60 * 1000;
/** A bare "yes" with no confirm id is accepted for this long, and only from the same channel. */
export const BARE_YES_MS = 2 * 60 * 1000;

@Injectable()
export class ToolsService {
  private readonly pending = new Map<string, Pending>();
  searchFetch: typeof fetch = fetch;

  constructor(private readonly prisma: PrismaService) {}

  async handle(userId: string, text: string, now = new Date(), context: ToolContext = {}): Promise<ToolResult | null> {
    const clock = Date.now();
    for (const [key, item] of this.pending) {
      if (item.expires < clock) this.pending.delete(key);
    }
    const language = await this.replyLanguage(userId, text);
    const intent = detectIntent(text, now);
    if (!intent) return null;
    if (intent === "confirm") return this.confirm(userId, language, context);
    if (intent === "cancel") {
      const pending = this.find(userId, context);
      if (pending) this.pending.delete(pending.id);
      return { text: phrase(language, "cancelled"), source: "command" };
    }
    if (intent.tool === "rejected") return { text: phrase(language, "unavailable"), source: "command" };
    return this.run(userId, intent, language, { ...context, fromModel: false });
  }

  async fromModel(userId: string, reply: string, context: ToolContext = {}): Promise<ToolResult | null> {
    const call = toolFromModel(reply);
    if (!call || !TOOLS[call.tool]) return null;
    return this.run(userId, call, await this.language(userId), { ...context, fromModel: true });
  }

  async run(userId: string, call: ToolCall, language = "en" as Language, context: ToolContext & { fromModel?: boolean } = {}): Promise<ToolResult> {
    if (!TOOLS[call.tool]) return this.finish(userId, call.tool, false, phrase(language, "unavailable"));
    let args: Record<string, string>;
    try {
      args = validateArgs(call.tool, call.args);
    } catch (error) {
      return this.finish(userId, call.tool, false, error instanceof Error ? error.message : phrase(language, "invalid"));
    }
    if (call.tool === "propose_memory") {
      if (containsSecret(args.note)) return this.finish(userId, call.tool, false, phrase(language, "secret"));
      return this.ask(userId, context, "save_memory", args, phrase(language, "ask", args.note));
    }
    const sensitive = TOOLS[call.tool].sensitive
      || (context.fromModel === true && MODEL_CONFIRM_TOOLS.has(call.tool))
      || (call.tool === "open_app" && appNeedsConfirm(args.name))
      || (call.tool === "open_url" && urlNeedsConfirm(args.url));
    if (sensitive) {
      const label = args.next ? `${args.title || args.note} -> ${args.next}` : args.title || args.note || args.body || args.name || args.url || call.tool;
      return this.ask(userId, context, call.tool, args, phrase(language, "confirm", label));
    }
    return this.execute(userId, call.tool, args, language);
  }

  private ask(userId: string, context: ToolContext, tool: string, args: Record<string, string>, text: string): ToolResult {
    const id = randomUUID();
    const now = Date.now();
    // One open question per user and channel: a newer proposal replaces an older one from the same device.
    for (const [key, item] of this.pending) {
      if (item.userId === userId && item.channel === (context.channel ?? "")) this.pending.delete(key);
    }
    this.pending.set(id, { id, userId, channel: context.channel ?? "", tool, args, created: now, expires: now + CONFIRM_ID_MS });
    return { text, source: "command", confirm: { id, label: text } };
  }

  /** With an id: that exact action. Without one: the latest action proposed to this channel in the last two minutes. */
  private find(userId: string, context: ToolContext, now = Date.now()): Pending | null {
    if (context.confirmId) {
      const item = this.pending.get(context.confirmId);
      return item && item.userId === userId && item.expires >= now ? item : null;
    }
    let latest: Pending | null = null;
    for (const item of this.pending.values()) {
      if (item.userId !== userId || item.channel !== (context.channel ?? "")) continue;
      if (now - item.created > BARE_YES_MS) continue;
      if (!latest || item.created > latest.created) latest = item;
    }
    return latest;
  }

  private async confirm(userId: string, language: Language, context: ToolContext): Promise<ToolResult> {
    const pending = this.find(userId, context);
    if (!pending) return { text: phrase(language, "nothing"), source: "command" };
    this.pending.delete(pending.id);
    return this.execute(userId, pending.tool, pending.args, language);
  }

  private async execute(userId: string, tool: string, args: Record<string, string>, language: Language): Promise<ToolResult> {
    const spec = TOOLS[tool];
    try {
      const result = await withTimeout(this.dispatch(userId, tool, args, language), spec?.timeoutMs ?? 2000);
      return this.finish(userId, tool, true, result.text, result.clientAction);
    } catch (error) {
      const message = error instanceof Error && error.message === "timeout" ? phrase(language, "timeout") : phrase(language, "invalid");
      return this.finish(userId, tool, false, message);
    }
  }

  private async dispatch(userId: string, tool: string, args: Record<string, string>, language: Language): Promise<Pick<ToolResult, "text" | "clientAction">> {
    if (tool === "time") return { text: phrase(language, "time", new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })) };
    if (tool === "date") return { text: phrase(language, "date", new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })) };
    if (tool === "list_reminders" || tool === "due_reminders") {
      const rows = await this.prisma.reminder.findMany({ where: { userId, ...(tool === "due_reminders" ? { done: false, dueAt: { lte: new Date() } } : {}) }, orderBy: { dueAt: "asc" }, take: 8 });
      return { text: rows.length ? rows.map((item) => item.title).join(", ") : phrase(language, "none") };
    }
    if (tool === "create_reminder") {
      await this.prisma.reminder.create({ data: { userId, title: args.title, dueAt: new Date(args.dueAt) } });
      return { text: `${phrase(language, "saved")} ${args.title}` };
    }
    if (tool === "update_reminder") {
      const row = await this.findByTitle(this.prisma.reminder, userId, args.title);
      if (!row) return { text: phrase(language, "none") };
      await this.prisma.reminder.updateMany({ where: { id: row.id, userId }, data: { title: args.next } });
      return { text: phrase(language, "updated") };
    }
    if (tool === "delete_reminder") {
      const row = await this.findByTitle(this.prisma.reminder, userId, args.title);
      if (!row) return { text: phrase(language, "none") };
      await this.prisma.reminder.deleteMany({ where: { id: row.id, userId } });
      return { text: phrase(language, "deleted") };
    }
    if (tool === "list_notes") {
      const rows = await this.prisma.note.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 8 });
      return { text: rows.length ? rows.map((item) => item.title).join(", ") : phrase(language, "none") };
    }
    if (tool === "create_note") {
      if (containsSecret(args.body)) return { text: phrase(language, "secret") };
      await this.prisma.note.create({ data: { userId, title: args.body.slice(0, 48), body: args.body } });
      return { text: phrase(language, "saved") };
    }
    if (tool === "update_note") {
      const row = await this.findByTitle(this.prisma.note, userId, args.title);
      if (!row) return { text: phrase(language, "none") };
      if (containsSecret(args.body)) return { text: phrase(language, "secret") };
      await this.prisma.note.updateMany({ where: { id: row.id, userId }, data: { body: args.body, title: args.body.slice(0, 48) } });
      return { text: phrase(language, "updated") };
    }
    if (tool === "delete_note") {
      const row = await this.findByTitle(this.prisma.note, userId, args.title);
      if (!row) return { text: phrase(language, "none") };
      await this.prisma.note.deleteMany({ where: { id: row.id, userId } });
      return { text: phrase(language, "deleted") };
    }
    if (tool === "search_history") {
      const rows = await this.prisma.conversation.findMany({
        where: { userId, OR: [{ title: { contains: args.query, mode: "insensitive" } }, { messages: { some: { text: { contains: args.query, mode: "insensitive" } } } }] },
        orderBy: { createdAt: "desc" },
        take: 5,
      });
      return { text: rows.length ? rows.map((item) => item.title).join(", ") : phrase(language, "none") };
    }
    if (tool === "save_memory") {
      if (containsSecret(args.note)) return { text: phrase(language, "secret") };
      await this.prisma.userMemory.create({ data: { userId, note: args.note } });
      return { text: phrase(language, "saved") };
    }
    if (tool === "list_memory") {
      const rows = await this.prisma.userMemory.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 8 });
      return { text: rows.length ? rows.map((item) => item.note).join(" | ") : phrase(language, "none") };
    }
    if (tool === "update_memory") {
      const row = await this.prisma.userMemory.findFirst({ where: { userId, note: { contains: args.note, mode: "insensitive" } } });
      if (!row) return { text: phrase(language, "none") };
      if (containsSecret(args.next)) return { text: phrase(language, "secret") };
      await this.prisma.userMemory.updateMany({ where: { id: row.id, userId }, data: { note: args.next } });
      return { text: phrase(language, "updated") };
    }
    if (tool === "delete_memory") {
      const row = await this.prisma.userMemory.findFirst({ where: { userId, note: { contains: args.note, mode: "insensitive" } } });
      if (!row) return { text: phrase(language, "none") };
      await this.prisma.userMemory.deleteMany({ where: { id: row.id, userId } });
      return { text: phrase(language, "deleted") };
    }
    if (tool === "set_language") {
      await this.prisma.userSettings.upsert({ where: { userId }, update: { language: args.language }, create: { userId, language: args.language } });
      return { text: phrase(languageOf(args.language), "language", args.language) };
    }
    if (tool === "open_app") return { text: `Open ${args.name} on Windows.`, clientAction: { type: "open-app", name: args.name } };
    if (tool === "open_url") return { text: `Open ${new URL(args.url).hostname}.`, clientAction: { type: "open-url", url: args.url } };
    if (tool === "search_web") {
      const answer = await searchWeb(args.query, this.searchFetch);
      if (!answer.text) return { text: phrase(language, answer.limited ? "searchLimit" : "none") };
      return { text: answer.text };
    }
    if (tool === "weather") {
      const line = await readWeather(args.place, this.searchFetch);
      if (!line) return { text: phrase(language, "weatherMiss") };
      return { text: phrase(language, "weather", line) };
    }
    return { text: phrase(language, "unavailable") };
  }

  async listNotes(userId: string, page: PageQuery = {}) {
    return this.prisma.note.findMany({ where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], ...pageArgs(page) });
  }

  async addNote(userId: string, body: string) {
    if (containsSecret(body)) throw new Error("I will not save passwords or sign-in secrets.");
    return this.prisma.note.create({ data: { userId, title: body.slice(0, 48), body } });
  }

  async updateNote(userId: string, id: string, body: string) {
    if (containsSecret(body)) throw new Error("I will not save passwords or sign-in secrets.");
    await this.prisma.note.updateMany({ where: { id, userId }, data: { body, title: body.slice(0, 48) } });
    return this.prisma.note.findFirst({ where: { id, userId } });
  }

  async deleteNote(userId: string, id: string) {
    await this.prisma.note.deleteMany({ where: { id, userId } });
    return { ok: true };
  }

  async addMemory(userId: string, note: string) {
    if (containsSecret(note)) throw new Error("I will not save passwords or sign-in secrets.");
    return this.prisma.userMemory.create({ data: { userId, note } });
  }

  async updateMemory(userId: string, id: string, note: string) {
    if (containsSecret(note)) throw new Error("I will not save passwords or sign-in secrets.");
    await this.prisma.userMemory.updateMany({ where: { id, userId }, data: { note } });
    return this.prisma.userMemory.findFirst({ where: { id, userId } });
  }

  private async findByTitle(model: { findFirst: (args: { where: { userId: string; title: { contains: string; mode: "insensitive" } } }) => Promise<{ id: string } | null> }, userId: string, title: string) {
    return model.findFirst({ where: { userId, title: { contains: title, mode: "insensitive" } } });
  }

  private async language(userId: string): Promise<Language> {
    const settings = await this.prisma.userSettings.findUnique({ where: { userId } });
    return languageOf(settings?.language);
  }

  private async replyLanguage(userId: string, text: string): Promise<Language> {
    const settings = await this.prisma.userSettings.findUnique({ where: { userId } });
    if (settings?.language === "auto") return languageFromText(text);
    return languageOf(settings?.language);
  }

  private async finish(userId: string, tool: string, ok: boolean, text: string, clientAction?: ToolResult["clientAction"]): Promise<ToolResult> {
    const detail = containsSecret(text) ? "redacted" : text.slice(0, 180);
    try {
      await this.prisma.actionLog.create({ data: { userId, tool: tool.slice(0, 40), ok, detail } });
    } catch {
      // A log failure does not undo the user's action.
    }
    return { text, source: "command", clientAction };
  }
}

export function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    work.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

export { resetSearchClock };
