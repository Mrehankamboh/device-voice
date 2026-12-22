import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { LOOPBACK_HOST, assertLoopback } from "./host.js";
import { assertHttpsBase, chatComplete } from "./llm.js";
import { LOG_LIMIT, createRuntime } from "./server.js";
import { contentTypeIs, hostAllowed, originAllowed } from "./session.js";
import { createSpeaker, transcribeWav } from "./speech.js";
import type { PhoneClient } from "./phone/actions.js";
import type { WindowsIo } from "./windows/actions.js";

test("non-loopback bind is rejected", () => {
  assert.equal(LOOPBACK_HOST, "127.0.0.1");
  assert.throws(() => assertLoopback("0.0.0.0"));
  assert.doesNotThrow(() => assertLoopback(LOOPBACK_HOST));
});

test("missing key does not call fetch", async () => {
  let calls = 0;
  await assert.rejects(() =>
    chatComplete({
      apiKey: undefined,
      apiBase: "https://llm.example/v1",
      model: "local",
      messages: [],
      fetchImpl: async () => {
        calls += 1;
        return new Response("{}");
      },
    }),
  );
  assert.equal(calls, 0);
});

test("LLM base URL that is not https is rejected", () => {
  assert.throws(() => assertHttpsBase("http://llm.example/v1"));
  assert.equal(assertHttpsBase("https://llm.example/v1"), "https://llm.example/v1");
});

test("a redirect to another host is rejected", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      chatComplete({
        apiKey: "sk-test-secret",
        apiBase: "https://llm.example/v1",
        model: "local",
        messages: [{ role: "user", content: "hi" }],
        fetchImpl: async () => {
          calls += 1;
          return new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } });
        },
      }),
    /redirect host rejected/,
  );
  assert.equal(calls, 1);
});

test("chat requires the session cookie and does not call fetch without a key", async () => {
  let calls = 0;
  const runtime = createRuntime({
    config: { apiKey: undefined, apiBase: "", model: "" },
    fetchImpl: async () => {
      calls += 1;
      return new Response("{}");
    },
    windows: idleWindows(),
    phone: idlePhone(),
    speaker: silentSpeaker(),
  });
  const server = http.createServer(runtime.ui);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  try {
    const page = await request(port, "GET", "/");
    assert.equal(page.status, 200);
    assert.match(String(page.headers["content-security-policy"]), /default-src 'self'/);
    assert.match(String(page.headers["set-cookie"]), /HttpOnly/);
    assert.match(String(page.headers["set-cookie"]), /SameSite=Strict/);
    const denied = await request(port, "POST", "/api/chat", JSON.stringify({ text: "hello" }));
    assert.equal(denied.status, 401);
    const missing = await request(port, "POST", "/api/chat", JSON.stringify({ text: "hello" }), {
      cookie: `dv_session=${runtime.sessionToken}`,
    });
    assert.equal(missing.status, 200);
    assert.match(missing.body, /model key/);
    assert.equal(calls, 0);
    const time = await request(port, "POST", "/api/chat", JSON.stringify({ text: "what time is it" }), {
      cookie: `dv_session=${runtime.sessionToken}`,
    });
    assert.equal(time.status, 200);
    assert.match(time.body, /time is/i);
    assert.equal(calls, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("host, origin, and content type guards stop DNS rebinding and cross-site posts", async () => {
  assert.equal(hostAllowed("127.0.0.1:4000", 4000), true);
  assert.equal(hostAllowed("localhost:4000", 4000), true);
  assert.equal(hostAllowed("attacker.example:4000", 4000), false);
  assert.equal(hostAllowed("127.0.0.1:4001", 4000), false);
  assert.equal(hostAllowed(undefined, 4000), false);
  assert.equal(originAllowed(undefined, 4000), true);
  assert.equal(originAllowed("http://127.0.0.1:4000", 4000), true);
  assert.equal(originAllowed("http://attacker.example:4000", 4000), false);
  assert.equal(originAllowed("null", 4000), false);
  assert.equal(contentTypeIs("application/json; charset=utf-8", "application/json"), true);
  assert.equal(contentTypeIs("text/plain", "application/json"), false);
  const calls: string[] = [];
  const { port, runtime, close } = await serve({ windows: recordingWindows(calls) });
  const cookie = `dv_session=${runtime.sessionToken}`;
  const body = JSON.stringify({ text: "youtube kholo" });
  try {
    const rebound = await raw(port, "GET", "/", undefined, { host: `attacker.example:${port}` });
    assert.equal(rebound.status, 403);
    assert.equal(rebound.headers["set-cookie"], undefined);
    const named = await raw(port, "GET", "/", undefined, { host: `localhost:${port}` });
    assert.equal(named.status, 200);
    const foreignHost = await raw(port, "POST", "/api/chat", body, { host: `attacker.example:${port}`, cookie, "content-type": "application/json" });
    assert.equal(foreignHost.status, 403);
    const foreignOrigin = await raw(port, "POST", "/api/chat", body, { cookie, origin: "http://attacker.example", "content-type": "application/json" });
    assert.equal(foreignOrigin.status, 403);
    const crossSite = await raw(port, "POST", "/api/chat", body, { cookie, "sec-fetch-site": "cross-site", "content-type": "application/json" });
    assert.equal(crossSite.status, 403);
    const plain = await raw(port, "POST", "/api/chat", body, { cookie, "content-type": "text/plain" });
    assert.equal(plain.status, 415);
    const stop = await raw(port, "POST", "/api/stop", "", { cookie, "content-type": "text/plain" });
    assert.equal(stop.status, 415);
    assert.deepEqual(calls, []);
    const ok = await raw(port, "POST", "/api/chat", body, { cookie, origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json" });
    assert.equal(ok.status, 200);
    assert.deepEqual(calls, ["url:https://www.youtube.com/"]);
  } finally {
    await close();
  }
});

test("a WhatsApp message waits for a spoken yes and can be cancelled", async () => {
  const calls: string[] = [];
  let clock = 1_000_000;
  const { port, runtime, close } = await serve({ windows: recordingWindows(calls), now: () => clock });
  const say = (text: string) => chat(port, runtime.sessionToken, text);
  try {
    const asked = await say("Ali Khan ko whatsapp par hello bhejo");
    assert.match(asked, /Send 'hello' to Ali Khan \(\+923003333333\)\? Say yes to send\./);
    assert.deepEqual(calls, []);
    const sent = await say("yes");
    assert.match(sent, /Opened WhatsApp for Ali Khan/);
    assert.deepEqual(calls, ["url:https://wa.me/923003333333?text=hello"]);
    calls.length = 0;
    await say("Ali Khan ko whatsapp par hello bhejo");
    assert.match(await say("nahi"), /won't send/);
    assert.match(await say("yes"), /model key/);
    assert.deepEqual(calls, []);
    await say("Ali Khan ko whatsapp par hello bhejo");
    clock += 61_000;
    assert.match(await say("haan"), /timed out/);
    assert.deepEqual(calls, []);
    await say("Ali Khan ko whatsapp par hello bhejo");
    assert.match(await say("what time is it"), /time is/i);
    await say("yes");
    assert.deepEqual(calls, []);
    assert.match(await say("Ali ko whatsapp par hello bhejo"), /Which one: Ali Khan or Ali Raza\?/);
    assert.match(await say("me ko whatsapp par hello bhejo"), /don't have a number/);
    assert.deepEqual(calls, []);
  } finally {
    await close();
  }
});

test("calls dial an exact contact or spoken number, and ask first for a partial name", async () => {
  const calls: string[] = [];
  const { port, runtime, close } = await serve({ windows: recordingWindows(calls) });
  const say = (text: string) => chat(port, runtime.sessionToken, text);
  try {
    assert.match(await say("call Ali Khan"), /Calling Ali Khan \(\+923003333333\)\./);
    assert.deepEqual(calls, ["dial:923003333333"]);
    calls.length = 0;
    assert.match(await say("call 0300 1234567"), /Calling \+923001234567\./);
    assert.deepEqual(calls, ["dial:923001234567"]);
    calls.length = 0;
    assert.match(await say("call Sara"), /Call Sara Malik \(\+923005555555\)\? Say yes to call\./);
    assert.deepEqual(calls, []);
    assert.match(await say("ji haan"), /Calling Sara Malik/);
    assert.deepEqual(calls, ["dial:923005555555"]);
    calls.length = 0;
    assert.match(await say("call Ali"), /Which one: Ali Khan or Ali Raza\?/);
    assert.match(await say("call me"), /don't have a number/);
    assert.match(await say("call al"), /don't have a number/);
    assert.match(await say("phone number 0300 1234567 save karo"), /model key/);
    assert.deepEqual(calls, []);
  } finally {
    await close();
  }
});

test("an unlisted site from the model waits for yes, and tool errors stay generic", async () => {
  const calls: string[] = [];
  const windows = recordingWindows(calls);
  windows.openKnown = async () => {
    throw new Error("Start-Process : C:\\Users\\me\\secret.ps1 failed at line 3");
  };
  const { port, runtime, close } = await serve({
    windows,
    config: { apiKey: "sk-test-secret", apiBase: "https://llm.example/v1", model: "local" },
    fetchImpl: async () =>
      Response.json({ choices: [{ message: { tool_calls: [{ function: { name: "open_url", arguments: JSON.stringify({ url: "https://example.com/page" }) } }] } }] }),
  });
  const say = (text: string) => chat(port, runtime.sessionToken, text);
  try {
    assert.match(await say("show me the example page"), /Open example\.com\?.*Say yes to open it\./);
    assert.deepEqual(calls, []);
    assert.match(await say("yes"), /Opened the link/);
    assert.deepEqual(calls, ["url:https://example.com/page"]);
    const failed = await say("open notepad");
    assert.match(failed, /I couldn't do that\./);
    assert.equal(failed.includes("secret.ps1"), false);
    assert.equal(runtime.logs.some((line) => line.includes("secret.ps1")), true);
  } finally {
    await close();
  }
});

test("the log keeps only the newest entries", async () => {
  const { runtime, close } = await serve({});
  const phone = http.createServer(runtime.phone);
  await new Promise<void>((resolve) => phone.listen(0, "127.0.0.1", () => resolve()));
  const phonePort = (phone.address() as { port: number }).port;
  try {
    for (let i = 0; i < LOG_LIMIT + 20; i += 1) {
      await raw(phonePort, "POST", "/v1/turn", "{}", { "content-type": "application/json", authorization: "Bearer nope" });
    }
    assert.equal(runtime.logs.length, LOG_LIMIT);
  } finally {
    await new Promise<void>((resolve) => phone.close(() => resolve()));
    await close();
  }
});

test("transcription that hangs is killed after the timeout", async () => {
  let killed = false;
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill() {
      killed = true;
    },
  });
  await assert.rejects(() => transcribeWav("C:\\nowhere.wav", 30, () => child), /timeout/);
  assert.equal(killed, true);
});

const BOOK = [
  { name: "Ali Khan", phone: "923003333333" },
  { name: "Ali Raza", phone: "923004444444" },
  { name: "Alina", phone: "923002222222" },
  { name: "Sara Malik", phone: "923005555555" },
];

async function serve(opts: {
  windows?: WindowsIo;
  now?: () => number;
  config?: { apiKey?: string; apiBase: string; model: string };
  fetchImpl?: (input: string, init: RequestInit) => Promise<Response>;
}) {
  const runtime = createRuntime({
    config: opts.config ?? { apiKey: undefined, apiBase: "", model: "" },
    fetchImpl: opts.fetchImpl ?? (async () => new Response("{}")),
    windows: opts.windows ?? idleWindows(),
    phone: idlePhone(),
    speaker: silentSpeaker(),
    contacts: () => BOOK,
    now: opts.now,
    whatsappDelayMs: 0,
  });
  const server = http.createServer(runtime.ui);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  return { port, runtime, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

async function chat(port: number, token: string, text: string): Promise<string> {
  const res = await raw(port, "POST", "/api/chat", JSON.stringify({ text }), { cookie: `dv_session=${token}`, "content-type": "application/json" });
  assert.equal(res.status, 200, res.body);
  return res.body
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice(5)) as { replace?: string; delta?: string })
    .map((event) => event.replace ?? event.delta ?? "")
    .join("");
}

function recordingWindows(calls: string[]): WindowsIo {
  return {
    ...idleWindows(),
    openUrl: async (url) => {
      calls.push(`url:${url}`);
    },
    openKnown: async (exe) => {
      calls.push(`known:${exe}`);
    },
    dial: async (phone) => {
      calls.push(`dial:${phone}`);
    },
  };
}

function raw(
  port: number,
  method: string,
  path: string,
  body: string | undefined,
  headers: Record<string, string>,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, method, path, headers: { ...headers, ...(body !== undefined ? { "content-length": Buffer.byteLength(body) } : {}) } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function request(
  port: number,
  method: string,
  path: string,
  body?: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, method, path, headers: { ...headers, ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}) } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function silentSpeaker() {
  return createSpeaker(() => ({ stdin: { write() {}, end() {} }, kill() {} }));
}

function idleWindows(): WindowsIo {
  return {
    shortcuts: async () => [],
    listWindows: async () => [],
    uiDump: async () => [],
    focused: async () => null,
    openShortcut: async () => undefined,
    openKnown: async () => undefined,
    openUrl: async () => undefined,
    click: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    volume: async () => undefined,
  };
}

function idlePhone(): PhoneClient {
  return {
    status: async () => ({ connected: false }),
    captureScreen: async () => ({ locked: false }),
    dumpUi: async () => ({ nodes: [] }),
    openApp: async () => ({}),
    openUrl: async () => undefined,
    tapText: async () => undefined,
    typeText: async () => undefined,
    sendKey: async () => undefined,
    foregroundApp: async () => ({ packageName: null }),
  };
}
