import assert from "node:assert/strict";
import test from "node:test";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { UnauthorizedException } from "@nestjs/common";
import { hashPassword, verifyPassword } from "../src/auth/password";
import { accessExpiry, readAccess, readRefresh, signAccess, signRefresh } from "../src/auth/token";
import { sessionSecretProblem } from "../src/auth/secret";
import { AuthService } from "../src/auth/auth.service";
import { LoginDto, RegisterDto } from "../src/auth/auth.controller";
import { allowedOrigin, extraOrigins } from "../src/common/cors";
import { allowedHosts, hostAllowed } from "../src/common/host-guard";
import { pageArgs } from "../src/common/pagination";
import { allow, allowApi, allowAuth, API_PER_SESSION, AUTH_GLOBAL_CAP, AUTH_PER_IDENTITY, resetLimits } from "../src/common/rate-limit";
import { FREE_TIER_NOTICE, geminiRequest } from "../src/ai/privacy";
import { assertFreeModel, FreeTierLimiter, localAiUrl, LOCAL_TIMEOUT_MESSAGE, MISSING_KEY_MESSAGE, PAID_MODEL_MESSAGE, QUOTA_MESSAGE, TIMEOUT_MESSAGE } from "../src/ai/gemini.config";
import { completeGemini, streamGemini } from "../src/ai/gemini.client";
import { AiService, askLocalModel, HISTORY_TAKE } from "../src/ai/ai.service";
import { TurnDto } from "../src/ai/ai.controller";
import { parseCommand } from "../src/commands/commands.service";
import { containsSecret, detectIntent, dueFrom, toolFromModel, urlNeedsConfirm, validateArgs, weatherQuery } from "../src/tools/catalog";
import { explicitLookup, publicInfo } from "../src/tools/public-info";
import { resetSearchClock } from "../src/tools/search";
import { BARE_YES_MS, ToolsService, withTimeout } from "../src/tools/tools.service";
import { NoteDto } from "../src/tools/tools.module";
import { MemoryDto } from "../src/memory/memory.module";
import type { PrismaService } from "../src/prisma/prisma.service";
import { PlaybackRegistry, ProcessTimeoutError, startProcess, whisperArgs } from "../src/voice/voice.engine";
import { readTurn, SpeakDto } from "../src/voice/voice.module";
import { seedRefusal } from "../prisma/seed";

const SECRET = "unit-test-secret-that-is-long-enough-0123456789";

test("free model allowlist rejects paid names", () => {
  assert.equal(assertFreeModel("gemini-3.5-flash-lite"), "gemini-3.5-flash-lite");
  assert.throws(() => assertFreeModel("gemini-4-carbon"), new Error(PAID_MODEL_MESSAGE));
  assert.throws(() => assertFreeModel("gemini-3.1-pro-preview"), new Error(PAID_MODEL_MESSAGE));
});

test("local limiter stops at the free per-minute cap", () => {
  const limiter = new FreeTierLimiter();
  const now = new Date("2026-12-14T18:00:00.000Z");
  for (let i = 0; i < 10; i += 1) assert.equal(limiter.take("gemini-3.5-flash-lite", now), true);
  assert.equal(limiter.take("gemini-3.5-flash-lite", now), false);
});

test("local AI fallback refuses a remote host", () => {
  assert.equal(localAiUrl(undefined), null);
  assert.throws(() => localAiUrl("https://api.openai.com/v1"), /this computer/);
});

test("quota response stays on the same model", async () => {
  const calls: string[] = [];
  await assert.rejects(
    () => completeGemini({
      apiKey: "test-key",
      model: "gemini-3.5-flash-lite",
      system: "short",
      contents: [{ role: "user", text: "Hello" }],
      sleep: async () => undefined,
      fetchImpl: async (url) => {
        calls.push(url);
        return new Response("RESOURCE_EXHAUSTED quota", { status: 429 });
      },
    }),
    new Error(QUOTA_MESSAGE),
  );
  assert.equal(calls.length, 2);
  assert.ok(calls.every((url) => url.includes("gemini-3.5-flash-lite")));
  assert.ok(calls.every((url) => !url.includes("key=")));
});

test("gemini retries are counted against the free-tier budget", async () => {
  let retries = 0;
  let sent = 0;
  await assert.rejects(
    () => completeGemini({
      apiKey: "test-key",
      model: "gemini-3.5-flash-lite",
      system: "short",
      contents: [{ role: "user", text: "Hello" }],
      sleep: async () => undefined,
      beforeRetry: () => {
        retries += 1;
        return retries < 2;
      },
      fetchImpl: async () => {
        sent += 1;
        return new Response("server error", { status: 500 });
      },
    }),
    new Error(QUOTA_MESSAGE),
  );
  // First request, one counted retry, then the budget said no before a third request went out.
  assert.equal(sent, 2);
  assert.equal(retries, 2);
});

function hangUntilAborted(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new DOMException("aborted", "AbortError")));
  });
}

test("gemini, stream, and local model calls time out with a clear message", async () => {
  await assert.rejects(
    () => completeGemini({ apiKey: "k", model: "gemini-3.5-flash-lite", system: "s", contents: [{ role: "user", text: "hi" }], fetchImpl: hangUntilAborted, timeoutMs: 20 }),
    new Error(TIMEOUT_MESSAGE),
  );
  await assert.rejects(async () => {
    for await (const _ of streamGemini({ apiKey: "k", model: "gemini-3.5-flash-lite", system: "s", contents: [{ role: "user", text: "hi" }], fetchImpl: hangUntilAborted, timeoutMs: 20 })) {
      // no tokens expected
    }
  }, new Error(TIMEOUT_MESSAGE));
  const slowBody = async (_url: string, init?: RequestInit) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hel\"}]}}]}\n"));
      init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
    },
  }), { status: 200 });
  const tokens: string[] = [];
  await assert.rejects(async () => {
    for await (const token of streamGemini({ apiKey: "k", model: "gemini-3.5-flash-lite", system: "s", contents: [{ role: "user", text: "hi" }], fetchImpl: slowBody, timeoutMs: 50 })) tokens.push(token);
  }, new Error(TIMEOUT_MESSAGE));
  assert.deepEqual(tokens, ["Hel"]);
  const local = await askLocalModel(new URL("http://127.0.0.1:11434/api/generate"), "local", "s", [], hangUntilAborted, 20);
  assert.deepEqual(local, { source: "unavailable", text: LOCAL_TIMEOUT_MESSAGE });
});

test("whisper and piper processes are killed when they run too long", async () => {
  const job = startProcess(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], undefined, 200);
  await assert.rejects(job.done, (error: unknown) => error instanceof ProcessTimeoutError);
  assert.notEqual(job.child.exitCode === null && job.child.signalCode === null, true);
  const quick = startProcess(process.execPath, ["-e", "process.stdout.write('ok')"], undefined, 10_000);
  assert.equal((await quick.done).stdout, "ok");
});

test("local commands do not need a model", () => {
  const now = new Date("2026-12-14T15:05:00");
  const time = parseCommand("what time is it", now);
  assert.ok(time?.say.includes(":"));
  assert.equal(parseCommand("open WhatsApp", now), null);
});

test("playback interrupt stops the active job", () => {
  const registry = new PlaybackRegistry();
  let killed = false;
  registry.track("user", { kill: () => { killed = true; } });
  assert.equal(registry.interrupt("user"), true);
  assert.equal(killed, true);
  assert.equal(registry.interrupt("user"), false);
});

test("voice jobs are tracked one by one: speaking never kills a transcription", () => {
  const registry = new PlaybackRegistry();
  const killed: string[] = [];
  const listen = registry.track("user", { kill: () => killed.push("transcribe") }, "transcribe");
  const speakA = registry.track("user", { kill: () => killed.push("speakA") }, "speak");
  assert.deepEqual(killed, []);
  // The transcription finishing removes only itself, so the reply that is speaking keeps going.
  registry.release(listen);
  assert.deepEqual(killed, []);
  assert.equal(registry.size("user"), 1);
  // A new reply replaces the old one, and the old reply's cleanup cannot remove the new one.
  registry.track("user", { kill: () => killed.push("speakB") }, "speak");
  assert.deepEqual(killed, ["speakA"]);
  registry.release(speakA);
  assert.equal(registry.size("user"), 1);
  // Interrupt stops speech only.
  registry.track("user", { kill: () => killed.push("transcribe2") }, "transcribe");
  assert.equal(registry.interrupt("user"), true);
  assert.deepEqual(killed, ["speakA", "speakB"]);
  assert.equal(registry.size("user"), 1);
  // Another user's speech is untouched.
  registry.track("other", { kill: () => killed.push("other") }, "speak");
  registry.interrupt("user");
  assert.equal(killed.includes("other"), false);
});

function toolPrisma() {
  const memories: { note: string }[] = [];
  const updates: unknown[] = [];
  const reminders: { title: string; dueAt: Date }[] = [];
  const prisma = {
    userSettings: { findUnique: async () => ({ language: "en" }), upsert: async () => ({}) },
    reminder: { findMany: async () => [], create: async ({ data }: { data: { title: string; dueAt: Date } }) => { reminders.push(data); return data; }, updateMany: async () => ({}), deleteMany: async () => ({}), findFirst: async () => null },
    note: { findMany: async () => [], create: async () => ({}), updateMany: async () => ({}), deleteMany: async () => ({}), findFirst: async () => null },
    userMemory: {
      create: async ({ data }: { data: { note: string } }) => { memories.push(data); return data; },
      findMany: async () => memories,
      findFirst: async () => ({ id: "m1", note: "tea" }),
      updateMany: async (args: unknown) => { updates.push(args); return {}; },
      deleteMany: async () => ({}),
    },
    conversation: { findMany: async () => [] },
    actionLog: { create: async () => ({}) },
  };
  return { prisma, memories, updates, reminders, tools: new ToolsService(prisma as unknown as PrismaService) };
}

test("tools reject secrets, shells, and unapproved actions", async () => {
  const { tools, memories } = toolPrisma();
  const asked = await tools.handle("user", "remember that I like mint");
  assert.match(asked?.text || "", /Save this memory/);
  assert.equal(memories.length, 0);
  await tools.handle("user", "yes");
  assert.equal(memories[0]?.note, "I like mint");
  const secret = await tools.handle("user", "remember that my password is hunter2");
  assert.match(secret?.text || "", /password/i);
  assert.equal(memories.length, 1);
  const remove = await tools.handle("user", "delete reminder dentist");
  assert.ok(remove?.confirm);
  assert.match((await tools.handle("user", "open cmd"))?.text || "", /not available/i);
  assert.throws(() => validateArgs("create_note", { body: "hello", shell: "cmd" }));
  assert.equal(toolFromModel("{\"tool\":\"run_shell\",\"args\":{}}")?.tool, "run_shell");
  assert.equal(detectIntent("open notepad")?.tool, "open_app");
  assert.equal(detectIntent("Make a note: buy milk")?.tool, "create_note");
  const weather = detectIntent("what the weather in lahore");
  assert.equal(weather && typeof weather === "object" ? weather.tool : "", "weather");
  assert.equal(weather && typeof weather === "object" ? weather.args.place : "", "lahore");
  tools.searchFetch = async () => new Response("Lahore: Clear, +18C", { status: 200 });
  assert.match((await tools.handle("user", "what the weather in lahore"))?.text || "", /Lahore: Clear/);
  assert.equal(containsSecret("api key abc"), true);
  tools.searchFetch = async () => new Response(JSON.stringify({ AbstractText: "" }), { status: 200 });
  resetSearchClock();
  assert.match((await tools.handle("user", "search for local weather"))?.text || "", /paid search/i);
  await assert.rejects(() => withTimeout(new Promise(() => undefined), 20), /timeout/);
});

test("a confirmation only runs the action it was shown for", async () => {
  const { tools, memories } = toolPrisma();
  const phone = { channel: "session-phone" };
  const desk = { channel: "session-desk" };
  const asked = await tools.handle("user", "remember that I like chai", new Date(), phone);
  assert.ok(asked?.confirm?.id);
  // Another device saying "yes" does not approve the phone's pending action.
  assert.match((await tools.handle("user", "yes", new Date(), desk))?.text || "", /nothing/i);
  // A wrong id is refused even from the same device.
  assert.match((await tools.handle("user", "yes", new Date(), { ...phone, confirmId: "not-the-id" }))?.text || "", /nothing/i);
  assert.equal(memories.length, 0);
  // The exact id works.
  await tools.handle("user", "yes", new Date(), { ...desk, confirmId: asked?.confirm?.id });
  assert.equal(memories[0]?.note, "I like chai");
  // A bare "yes" from the same device is accepted only within two minutes.
  await tools.handle("user", "remember that I like rain", new Date(), phone);
  const realNow = Date.now;
  Date.now = () => realNow() + BARE_YES_MS + 1000;
  try {
    assert.match((await tools.handle("user", "yes", new Date(), phone))?.text || "", /nothing/i);
  } finally {
    Date.now = realNow;
  }
  assert.equal(memories.length, 1);
  await tools.handle("user", "yes", new Date(), phone);
  assert.equal(memories[1]?.note, "I like rain");
});

test("model-proposed edits wait for a yes", async () => {
  const { tools, updates } = toolPrisma();
  for (const reply of [
    "{\"tool\":\"update_memory\",\"args\":{\"note\":\"tea\",\"next\":\"coffee\"}}",
    "{\"tool\":\"update_note\",\"args\":{\"title\":\"milk\",\"body\":\"oat milk\"}}",
    "{\"tool\":\"update_reminder\",\"args\":{\"title\":\"call\",\"next\":\"call mom\"}}",
  ]) {
    const result = await tools.fromModel("user", reply, { channel: "c" });
    assert.ok(result?.confirm, reply);
  }
  assert.equal(updates.length, 0);
  // The same edit typed by the user runs straight away.
  await tools.handle("user", "update memory tea to coffee", new Date(), { channel: "c" });
  assert.equal(updates.length, 1);
});

test("redirect links on allowlisted sites need confirmation", () => {
  assert.equal(urlNeedsConfirm("https://www.google.com/search?q=lahore+weather"), false);
  assert.equal(urlNeedsConfirm("https://www.google.com/search?q=http+basics"), false);
  assert.equal(urlNeedsConfirm("https://www.google.com/url?q=https://evil.example"), true);
  assert.equal(urlNeedsConfirm("https://www.youtube.com/redirect?q=https%3A%2F%2Fevil.example"), true);
  assert.equal(urlNeedsConfirm("https://github.com/login?return_to=https://evil.example"), true);
  assert.equal(urlNeedsConfirm("https://github.com/out"), true);
  assert.equal(urlNeedsConfirm("https://evil.example/"), true);
});

test("argument checks apply shell rules only to program and address arguments", () => {
  assert.equal(validateArgs("create_note", { body: "Tom & Jerry; learn bash & cmd" }).body, "Tom & Jerry; learn bash & cmd");
  assert.equal(validateArgs("search_web", { query: "salt & pepper" }).query, "salt & pepper");
  assert.match(validateArgs("open_url", { url: "https://www.google.com/search?q=a&b=c" }).url, /q=a&b=c/);
  assert.throws(() => validateArgs("open_url", { url: "https://example.com/a|b" }), /not allowed/);
  assert.throws(() => validateArgs("open_url", { url: "http://example.com/" }), /https/);
  assert.throws(() => validateArgs("open_app", { name: "cmd" }), /not allowed/);
});

test("secret detection matches real secrets, not ordinary words", () => {
  assert.equal(containsSecret("pin this note"), false);
  assert.equal(containsSecret("change my password tomorrow"), false);
  assert.equal(containsSecret("my PIN 1234"), true);
  assert.equal(containsSecret("pin code: 98765"), true);
  assert.equal(containsSecret("password: x"), true);
  assert.equal(containsSecret("my password is hunter2"), true);
  assert.equal(containsSecret("password hunter2"), true);
  assert.equal(containsSecret("AIzaSyABCDEFGHIJKLMNOP"), true);
  assert.equal(containsSecret("sk-proj-ABCDEFGHIJKLMNOPQRSTUV"), true);
  assert.equal(containsSecret("4111 1111 1111 1111"), true);
  assert.equal(containsSecret("cvv 123"), true);
});

test("reminders read the spoken time in local time", () => {
  const now = new Date(2026, 11, 22, 14, 0, 0);
  const at = (text: string) => {
    const result = dueFrom(text, now);
    return { title: result.title, due: new Date(result.dueAt) };
  };
  const fivePm = at("call mom at 5pm");
  assert.equal(fivePm.title, "call mom");
  assert.deepEqual([fivePm.due.getDate(), fivePm.due.getHours(), fivePm.due.getMinutes()], [22, 17, 0]);
  const half = at("call mom at 5:30");
  assert.deepEqual([half.due.getDate(), half.due.getHours(), half.due.getMinutes()], [22, 17, 30]);
  const military = at("standup at 17:00");
  assert.deepEqual([military.title, military.due.getHours()], ["standup", 17]);
  const morning = at("gym at 9am");
  assert.deepEqual([morning.due.getDate(), morning.due.getHours()], [23, 9]);
  const soon = at("check the oven in 20 minutes");
  assert.equal(soon.title, "check the oven");
  assert.equal(soon.due.getTime() - now.getTime(), 20 * 60_000);
  const tomorrow = at("call the bank tomorrow at 9");
  assert.deepEqual([tomorrow.title, tomorrow.due.getDate(), tomorrow.due.getHours()], ["call the bank", 23, 9]);
  const plain = at("water the plants tomorrow");
  assert.deepEqual([plain.title, plain.due.getDate(), plain.due.getHours()], ["water the plants", 23, 9]);
  const none = at("buy milk");
  assert.equal(none.due.getTime() - now.getTime(), 60 * 60_000);
  const intent = detectIntent("remind me to call mom at 5 p.m.", now);
  assert.equal(intent && typeof intent === "object" ? intent.args.title : "", "call mom");
});

test("list pagination is optional and the default is unchanged", () => {
  assert.deepEqual(pageArgs({}), {});
  assert.deepEqual(pageArgs({ limit: "abc" }), {});
  assert.deepEqual(pageArgs({ limit: "20" }), { take: 20 });
  assert.deepEqual(pageArgs({ limit: "5000" }), { take: 100 });
  assert.deepEqual(pageArgs({ limit: "10", cursor: "ckabc123" }), { take: 10, cursor: { id: "ckabc123" }, skip: 1 });
  assert.deepEqual(pageArgs({ cursor: "bad id; drop" }), {});
});

test("text fields have length limits on HTTP and on the socket", async () => {
  const long = (n: number) => "a".repeat(n);
  assert.equal((await validate(plainToInstance(MemoryDto, { note: long(501) }))).length, 1);
  assert.equal((await validate(plainToInstance(MemoryDto, { note: long(500) }))).length, 0);
  assert.equal((await validate(plainToInstance(NoteDto, { body: long(1001) }))).length, 1);
  assert.equal((await validate(plainToInstance(SpeakDto, { text: long(4001) }))).length, 1);
  assert.equal((await validate(plainToInstance(TurnDto, { text: "yes", confirmId: long(81) }))).length, 1);
  assert.deepEqual(readTurn({ text: long(401) }), { error: "Keep a message under 400 characters." });
  assert.deepEqual(readTurn({ text: "hi", conversationId: "c1" }), { text: "hi", conversationId: "c1" });
  assert.equal("error" in readTurn({ text: "  " }), true);
  assert.equal("error" in readTurn(null), true);
});

test("access tokens are not refresh tokens and keep the session id", () => {
  const now = Date.now();
  const access = signAccess({ id: "user-1", email: "a@voice.local", sid: "s1" }, SECRET, now);
  const refresh = signRefresh("user-1", SECRET, now, "s1");
  assert.equal(readAccess(access, SECRET).email, "a@voice.local");
  assert.equal(readAccess(access, SECRET).sid, "s1");
  assert.equal(readRefresh(refresh.token, SECRET).userId, "user-1");
  assert.equal(readRefresh(refresh.token, SECRET).sid, "s1");
  assert.ok(accessExpiry(access, SECRET) > now);
  assert.throws(() => readAccess(refresh.token, SECRET), /bad token/);
  assert.throws(() => readRefresh(access, SECRET), /bad token/);
  assert.throws(() => readAccess(`${access}x`, SECRET), /bad token/);
  assert.throws(() => readAccess(signAccess({ id: "user-1", email: "a@voice.local" }, SECRET, now - 16 * 60 * 1000), SECRET), /bad token/);
  assert.equal(refresh.hash.length, 64);
});

test("the session secret must not be the placeholder or short", () => {
  assert.match(sessionSecretProblem(undefined) || "", /missing/);
  assert.match(sessionSecretProblem("replace-with-a-long-local-secret") || "", /placeholder/);
  assert.match(sessionSecretProblem("local-test-secret") || "", /32 characters/);
  assert.match(sessionSecretProblem("x".repeat(31)) || "", /randomBytes/);
  assert.equal(sessionSecretProblem("f".repeat(48)), null);
});

test("passwords are stored as scrypt hashes", () => {
  const stored = hashPassword("demo");
  assert.equal(stored.includes("demo"), false);
  assert.equal(verifyPassword("demo", stored), true);
  assert.equal(verifyPassword("wrong", stored), false);
});

test("new passwords need 8 characters, sign-in still takes old short ones, emails are lowercased", async () => {
  const shortRegister = plainToInstance(RegisterDto, { email: "A@Voice.Local", name: "A", password: "demo" });
  assert.equal((await validate(shortRegister)).length, 1);
  const register = plainToInstance(RegisterDto, { email: "  New@Voice.Local ", name: "A", password: "long-enough" });
  assert.equal((await validate(register)).length, 0);
  assert.equal(register.email, "new@voice.local");
  const login = plainToInstance(LoginDto, { email: "Demo@Voice.Local", password: "demo" });
  assert.equal((await validate(login)).length, 0);
  assert.equal(login.email, "demo@voice.local");
});

function authHarness(options: { exact?: unknown; insensitive?: unknown; deleted?: number } = {}) {
  const created: unknown[] = [];
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { email?: string; id?: string } }) => (where.id ? { id: where.id, email: "a@voice.local", name: "A" } : options.exact ?? null),
      findFirst: async () => options.insensitive ?? null,
      create: async ({ data }: { data: { email: string; name: string } }) => ({ id: "new", ...data }),
    },
    refreshToken: {
      create: async (args: unknown) => { created.push(args); return {}; },
      findUnique: async () => ({ id: "row-1", userId: "user-1", expiresAt: new Date(Date.now() + 60_000) }),
      deleteMany: async () => ({ count: options.deleted ?? 1 }),
    },
  };
  return { created, auth: new AuthService(prisma as unknown as PrismaService) };
}

test("sign-in finds accounts saved with mixed-case emails", async () => {
  const before = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = SECRET;
  try {
    const legacy = { id: "u1", email: "Rehan@Voice.Local", name: "Rehan", passwordHash: hashPassword("demo") };
    const { auth } = authHarness({ insensitive: legacy });
    const session = await auth.login({ email: "rehan@voice.local", password: "demo" });
    assert.equal(session.user.id, "u1");
    assert.ok(readAccess(session.token, SECRET).sid);
    const taken = authHarness({ insensitive: legacy });
    await assert.rejects(() => taken.auth.register({ email: "REHAN@voice.local", name: "R", password: "long-enough" }), /already exists/);
  } finally {
    process.env.SESSION_SECRET = before;
  }
});

test("a refresh token used twice at once gives the second caller 401", async () => {
  const before = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = SECRET;
  try {
    const token = signRefresh("user-1", SECRET, Date.now(), "s1").token;
    const lost = authHarness({ deleted: 0 });
    await assert.rejects(() => lost.auth.refresh(token), (error: unknown) => error instanceof UnauthorizedException);
    const won = authHarness({ deleted: 1 });
    const session = await won.auth.refresh(token);
    // The new tokens keep the same device session id.
    assert.equal(readAccess(session.token, SECRET).sid, "s1");
  } finally {
    process.env.SESSION_SECRET = before;
  }
});

test("rate limits are per account and per session, with a shared safety cap", () => {
  resetLimits();
  for (let i = 0; i < 8; i += 1) assert.equal(allow("auth", 8, 60_000, 5_000), true);
  assert.equal(allow("auth", 8, 60_000, 5_000), false);

  resetLimits();
  for (let i = 0; i < AUTH_PER_IDENTITY; i += 1) assert.equal(allowAuth("login", "phone@voice.local", "127.0.0.1", 1_000), true);
  assert.equal(allowAuth("login", "phone@voice.local", "127.0.0.1", 1_000), false);
  // Another account, or the same account on another route, is not locked out by the first.
  assert.equal(allowAuth("login", "desk@voice.local", "127.0.0.1", 1_000), true);
  assert.equal(allowAuth("refresh", "phone@voice.local", "127.0.0.1", 1_000), true);
  // The window passes.
  assert.equal(allowAuth("login", "phone@voice.local", "127.0.0.1", 62_000), true);

  resetLimits();
  let accepted = 0;
  for (let i = 0; i < AUTH_GLOBAL_CAP + 10; i += 1) if (allowAuth("login", `user${i}@voice.local`, "127.0.0.1", 1_000)) accepted += 1;
  assert.equal(accepted, AUTH_GLOBAL_CAP);

  resetLimits();
  for (let i = 0; i < API_PER_SESSION; i += 1) assert.equal(allowApi("Bearer token-a", "127.0.0.1", 1_000), true);
  assert.equal(allowApi("Bearer token-a", "127.0.0.1", 1_000), false);
  assert.equal(allowApi("Bearer token-b", "127.0.0.1", 1_000), true);
  resetLimits();
});

test("cors stays closed and only local Host names are served", () => {
  assert.equal(allowedOrigin(undefined), true);
  assert.equal(allowedOrigin("http://127.0.0.1:5173"), true);
  assert.equal(allowedOrigin("http://evil.example"), false);
  assert.equal(allowedOrigin("https://voice.example", extraOrigins("https://voice.example,http://evil.example")), true);
  assert.deepEqual(extraOrigins("http://evil.example"), []);
  const hosts = allowedHosts(3040);
  assert.equal(hostAllowed("127.0.0.1:3040", hosts), true);
  assert.equal(hostAllowed("localhost:3040", hosts), true);
  assert.equal(hostAllowed("10.0.2.2:3040", hosts), true);
  assert.equal(hostAllowed("evil.example:3040", hosts), false);
  assert.equal(hostAllowed("127.0.0.1:9999", hosts), false);
  assert.equal(hostAllowed("127.0.0.1", hosts), false);
  assert.equal(hostAllowed(undefined, hosts), false);
});

test("the demo seed refuses a production database", () => {
  assert.match(seedRefusal({ NODE_ENV: "production" }) || "", /Refusing to seed/);
  assert.equal(seedRefusal({ NODE_ENV: "development" }), null);
  assert.equal(seedRefusal({}), null);
});

test("gemini prompts stay off until sharing is enabled", () => {
  const blocked = geminiRequest({ share: false, name: "Rehan", language: "en", memories: ["tea"], messages: [{ role: "user", text: "hello" }] });
  assert.equal("blocked" in blocked, true);
  // Spoken aloud, so it is one short sentence; Settings shows the full notice about Google.
  if ("blocked" in blocked) assert.match(blocked.blocked, /not sent to Gemini.*Settings/);
  const sent = geminiRequest({
    share: true,
    name: "Rehan",
    language: "en",
    memories: ["password: hunter2", "AIzaSyABCDEFGHIJKLMNOP", "likes tea", "one", "two", "three"],
    messages: Array.from({ length: 20 }, (_, index) => ({ role: index % 2 ? "model" : "user", text: `note ${index} password: secret` })),
  });
  assert.equal("system" in sent, true);
  if ("system" in sent) {
    // privacy.ts keeps the last 16 turns on purpose (commit 92c315e).
    assert.equal(sent.contents.length, 16);
    assert.equal(sent.contents[1].role, "model");
    assert.equal(sent.system.includes("@"), false);
    assert.equal(sent.system.includes("AIza"), false);
    assert.equal(sent.system.includes("hunter2"), false);
    assert.equal(sent.contents.some((item) => item.text.includes("secret")), false);
    assert.match(sent.system, /likes tea/);
  }
});

function aiHarness(share: boolean) {
  const historyQueries: unknown[] = [];
  const prisma = {
    conversation: { findFirst: async () => ({ id: "conv-1" }), create: async () => ({ id: "conv-new" }) },
    message: {
      create: async () => ({}),
      findMany: async (args: unknown) => { historyQueries.push(args); return [{ role: "user", text: "Tell me a short fact" }]; },
    },
    user: { findUnique: async () => ({ name: "Rehan" }) },
    userSettings: { findUnique: async () => ({ sharePrompts: share, model: "gemini-3.5-flash-lite", language: "en" }) },
    userMemory: { findMany: async () => [] },
  };
  const tools = { handle: async () => null, fromModel: async () => null };
  return { historyQueries, ai: new AiService(prisma as unknown as PrismaService, tools as unknown as ToolsService) };
}

async function withNetworkSpy<T>(env: Record<string, string>, work: (hosts: string[]) => Promise<T>): Promise<T> {
  const realFetch = globalThis.fetch;
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(env)) {
    saved[key] = process.env[key];
    process.env[key] = env[key];
  }
  const hosts: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    hosts.push(url.hostname);
    if (url.hostname === "api.duckduckgo.com") return new Response(JSON.stringify({ AbstractText: "Honey never spoils." }), { status: 200 });
    if (url.hostname === "feeds.bbci.co.uk") return new Response("<rss><title><![CDATA[Markets rise today]]></title></rss>", { status: 200 });
    return new Response("{}", { status: 500 });
  }) as typeof fetch;
  try {
    return await work(hosts);
  } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test("sharing off keeps a generic question on this computer", async () => {
  // Without a Gemini key the turn goes to the (unset) local model.
  await withNetworkSpy({ GEMINI_API_KEY: "", LOCAL_AI_URL: "" }, async (hosts) => {
    const { ai } = aiHarness(false);
    const result = await ai.turn("user", "Tell me a short fact", "conv-1");
    assert.deepEqual(hosts, []);
    assert.equal(result.source, "unavailable");
    assert.equal(result.text, MISSING_KEY_MESSAGE);
  });
  // With a Gemini key, sharing off still blocks it, and nothing is fetched.
  await withNetworkSpy({ GEMINI_API_KEY: "test-key-not-real", LOCAL_AI_URL: "" }, async (hosts) => {
    const { ai } = aiHarness(false);
    const result = await ai.turn("user", "Who wrote Hamlet", "conv-1");
    assert.deepEqual(hosts, []);
    assert.equal(result.source, "unavailable");
    assert.match(result.text, /not sent to Gemini/);
  });
  // The notice says exactly this.
  assert.match(FREE_TIER_NOTICE, /While sharing is off, questions stay on this computer and are not sent to Gemini or to public lookup sites/);
});

test("public lookups run when sharing is on or when the user asks for one by name", async () => {
  await withNetworkSpy({ GEMINI_API_KEY: "", LOCAL_AI_URL: "" }, async (hosts) => {
    const { ai } = aiHarness(true);
    const result = await ai.turn("user", "Tell me a short fact about honey", "conv-1");
    assert.deepEqual(hosts, ["api.duckduckgo.com"]);
    assert.equal(result.text, "Honey never spoils.");
  });
  await withNetworkSpy({ GEMINI_API_KEY: "", LOCAL_AI_URL: "" }, async (hosts) => {
    const { ai } = aiHarness(false);
    const result = await ai.turn("user", "latest news", "conv-1");
    assert.deepEqual(hosts, ["feeds.bbci.co.uk"]);
    assert.match(result.text, /Markets rise today/);
  });
  assert.equal(explicitLookup("look up the capital of peru"), true);
  assert.equal(explicitLookup("weather in karachi"), true);
  assert.equal(explicitLookup("Tell me a short fact"), false);
  assert.equal(explicitLookup("who wrote hamlet"), false);
});

test("chat context is read from the current conversation only", async () => {
  await withNetworkSpy({ GEMINI_API_KEY: "", LOCAL_AI_URL: "" }, async () => {
    const { ai, historyQueries } = aiHarness(false);
    await ai.turn("user", "and what about tomorrow", "conv-1");
    assert.deepEqual(historyQueries[0], { where: { conversationId: "conv-1" }, orderBy: { createdAt: "desc" }, take: HISTORY_TAKE });
  });
});

test("public notes stay on free sources", async () => {
  const fact = await publicInfo("what is photosynthesis", async (input) => {
    assert.equal(new URL(String(input)).hostname, "api.duckduckgo.com");
    return new Response(JSON.stringify({ AbstractText: "Plants make food from light." }), { status: 200 });
  });
  assert.match(fact, /Plants make food/);
  const focused = await publicInfo("explain photosynthesis in two sentences", async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "api.duckduckgo.com") {
      assert.equal(url.searchParams.get("q"), "photosynthesis");
      return new Response(JSON.stringify({ AbstractText: "" }), { status: 200 });
    }
    assert.equal(url.searchParams.get("gsrsearch"), "photosynthesis");
    return new Response(JSON.stringify({ query: { pages: { "1": { extract: "Photosynthesis is how plants make food." } } } }), { status: 200 });
  });
  assert.match(focused, /plants make food/i);
  const mismatch = await publicInfo("explain photosynthesis in two sentences", async (input) => {
    const host = new URL(String(input)).hostname;
    if (host === "api.duckduckgo.com") return new Response(JSON.stringify({ AbstractText: "" }), { status: 200 });
    return new Response(JSON.stringify({ query: { pages: { "1": { extract: "Free will is a different topic." } } } }), { status: 200 });
  });
  assert.equal(mismatch, "");
  const wiki = await publicInfo("capital of france", async (input) => {
    const host = new URL(String(input)).hostname;
    if (host === "api.duckduckgo.com") return new Response(JSON.stringify({ AbstractText: "" }), { status: 200 });
    assert.equal(host, "en.wikipedia.org");
    return new Response(JSON.stringify({ query: { pages: { "1": { extract: "Paris is the capital of France." } } } }), { status: 200 });
  });
  assert.match(wiki, /Paris is the capital/);
  const news = await publicInfo("latest news", async (input) => {
    assert.equal(new URL(String(input)).hostname, "feeds.bbci.co.uk");
    return new Response("<rss><title>BBC News - World</title><title><![CDATA[Markets rise today]]></title></rss>", { status: 200 });
  });
  assert.match(news, /Markets rise today/);
  const looked = await publicInfo("look up photosynthesis", async (input) => {
    assert.equal(new URL(String(input)).searchParams.get("q"), "photosynthesis");
    return new Response(JSON.stringify({ AbstractText: "Plants make food from light." }), { status: 200 });
  });
  assert.match(looked, /Plants make food/);
});

test("whisper args keep the chosen language", () => {
  assert.deepEqual(whisperArgs("model.bin", "in.wav", "ur"), ["-m", "model.bin", "-f", "in.wav", "--no-timestamps", "-l", "ur"]);
});

test("spoken questions match through punctuation, fillers and repeats", () => {
  const now = new Date("2026-12-31T06:43:00");
  const tool = (text: string) => {
    const intent = detectIntent(text, now);
    return intent && typeof intent === "object" ? intent.tool : intent;
  };
  assert.equal(tool("What time is it? What time is it?"), "time");
  assert.equal(tool("Hey Nova, tell me what time it is."), "time");
  assert.equal(tool("What is the date today?"), "date");
  assert.equal(tool("what time should I leave"), null);
  assert.equal(weatherQuery("Tell me about weather of Lahore."), "lahore");
  assert.equal(weatherQuery("Tell me about whether of Lahore."), "lahore");
  assert.equal(weatherQuery("What's the weather like in Lahore today?"), "lahore");
  assert.equal(weatherQuery("How is the weather in Rahim Yar Khan?"), "rahim yar khan");
  assert.equal(weatherQuery("whether or not I should go"), null);
});

test("Roman Urdu questions about the time and date are answered locally", () => {
  const tool = (text: string) => {
    const intent = detectIntent(text, new Date("2027-01-01T10:05:00"));
    return intent && typeof intent === "object" ? intent.tool : intent;
  };
  assert.equal(tool("waqt kya hua hai"), "time");
  assert.equal(tool("kitne baj gaye"), "time");
  assert.equal(tool("aaj kaun sa din hai"), "date");
  assert.equal(weatherQuery("lahore ka mausam kaisa hai"), "lahore");
});
