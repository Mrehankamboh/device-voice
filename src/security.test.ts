import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { LOOPBACK_HOST, assertLoopback } from "./host.js";
import { assertHttpsBase, chatComplete } from "./llm.js";
import { createRuntime } from "./server.js";
import { createSpeaker } from "./speech.js";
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
