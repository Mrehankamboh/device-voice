import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, verifyPassword } from "../src/auth/password";
import { readAccess, readRefresh, signAccess, signRefresh } from "../src/auth/token";
import { allowedOrigin, extraOrigins } from "../src/common/cors";
import { allow, resetLimits } from "../src/common/rate-limit";
import { geminiRequest } from "../src/ai/privacy";
import { assertFreeModel, FreeTierLimiter, localAiUrl, PAID_MODEL_MESSAGE, QUOTA_MESSAGE } from "../src/ai/gemini.config";
import { completeGemini } from "../src/ai/gemini.client";
import { parseCommand } from "../src/commands/commands.service";
import { containsSecret, detectIntent, toolFromModel, validateArgs } from "../src/tools/catalog";
import { publicInfo } from "../src/tools/public-info";
import { resetSearchClock } from "../src/tools/search";
import { ToolsService, withTimeout } from "../src/tools/tools.service";
import type { PrismaService } from "../src/prisma/prisma.service";
import { PlaybackRegistry, whisperArgs } from "../src/voice/voice.engine";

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

test("tools reject secrets, shells, and unapproved actions", async () => {
  const memories: { note: string }[] = [];
  const prisma = {
    userSettings: { findUnique: async () => ({ language: "en" }), upsert: async () => ({}) },
    reminder: { findMany: async () => [], create: async () => ({}), updateMany: async () => ({}), deleteMany: async () => ({}), findFirst: async () => null },
    note: { findMany: async () => [], create: async () => ({}), updateMany: async () => ({}), deleteMany: async () => ({}), findFirst: async () => null },
    userMemory: {
      create: async ({ data }: { data: { note: string } }) => { memories.push(data); return data; },
      findMany: async () => memories,
      findFirst: async () => null,
      updateMany: async () => ({}),
      deleteMany: async () => ({}),
    },
    conversation: { findMany: async () => [] },
    actionLog: { create: async () => ({}) },
  };
  const tools = new ToolsService(prisma as unknown as PrismaService);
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

test("access tokens are not refresh tokens", () => {
  const secret = "unit-test-secret-16";
  const now = Date.now();
  const access = signAccess({ id: "user-1", email: "a@voice.local" }, secret, now);
  const refresh = signRefresh("user-1", secret, now);
  assert.equal(readAccess(access, secret).email, "a@voice.local");
  assert.equal(readRefresh(refresh.token, secret).userId, "user-1");
  assert.throws(() => readAccess(refresh.token, secret), /bad token/);
  assert.throws(() => readRefresh(access, secret), /bad token/);
  assert.throws(() => readAccess(`${access}x`, secret), /bad token/);
  assert.throws(() => readAccess(signAccess({ id: "user-1", email: "a@voice.local" }, secret, now - 16 * 60 * 1000), secret), /bad token/);
  assert.equal(refresh.hash.length, 64);
});

test("passwords are stored as scrypt hashes", () => {
  const stored = hashPassword("demo");
  assert.equal(stored.includes("demo"), false);
  assert.equal(verifyPassword("demo", stored), true);
  assert.equal(verifyPassword("wrong", stored), false);
});

test("rate limit and cors stay closed", () => {
  resetLimits();
  for (let i = 0; i < 8; i += 1) assert.equal(allow("auth", 8, 60_000, 5_000), true);
  assert.equal(allow("auth", 8, 60_000, 5_000), false);
  assert.equal(allowedOrigin(undefined), true);
  assert.equal(allowedOrigin("http://127.0.0.1:5173"), true);
  assert.equal(allowedOrigin("http://evil.example"), false);
  assert.equal(allowedOrigin("https://voice.example", extraOrigins("https://voice.example,http://evil.example")), true);
  assert.deepEqual(extraOrigins("http://evil.example"), []);
});

test("gemini prompts stay off until sharing is enabled", () => {
  const blocked = geminiRequest({ share: false, name: "Rehan", language: "en", memories: ["tea"], messages: [{ role: "user", text: "hello" }] });
  assert.equal("blocked" in blocked, true);
  if ("blocked" in blocked) assert.match(blocked.blocked, /Google/);
  const sent = geminiRequest({
    share: true,
    name: "Rehan",
    language: "en",
    memories: ["password: hunter2", "AIzaSyABCDEFGHIJKLMNOP", "likes tea", "one", "two", "three"],
    messages: Array.from({ length: 8 }, (_, index) => ({ role: "user", text: `note ${index} password: secret` })),
  });
  assert.equal("system" in sent, true);
  if ("system" in sent) {
    assert.equal(sent.contents.length, 6);
    assert.equal(sent.system.includes("@"), false);
    assert.equal(sent.system.includes("AIza"), false);
    assert.equal(sent.system.includes("hunter2"), false);
    assert.equal(sent.contents.some((item) => item.text.includes("secret")), false);
    assert.match(sent.system, /likes tea/);
  }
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
  const noted = geminiRequest({ share: true, name: "Rehan", language: "en", memories: [], messages: [{ role: "user", text: "hello" }], note: "Weather: Lahore: Clear" });
  assert.equal("system" in noted, true);
  if ("system" in noted) assert.match(noted.system, /Lahore: Clear/);
});

test("whisper args keep the chosen language", () => {
  assert.deepEqual(whisperArgs("model.bin", "in.wav", "ur"), ["-m", "model.bin", "-f", "in.wav", "--no-timestamps", "-l", "ur"]);
});
