import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { phoneResponse } from "./pair/http.js";
import { assertLanBind, createPairing } from "./pair/store.js";
import { createRuntime } from "./server.js";
import { createSpeaker } from "./speech.js";
import type { PhoneClient } from "./phone/actions.js";
import type { WindowsIo } from "./windows/actions.js";

test("expired and wrong pairing codes fail", () => {
  let now = 1_000;
  const pairing = createPairing(() => now);
  const code = pairing.start();
  assert.throws(() => pairing.redeem(code === "000000" ? "000001" : "000000"), /wrong code/);
  now = 1_000 + 120_001;
  assert.throws(() => pairing.redeem(code), /expired/);
});

test("the LAN listener stays down until pairing starts and does not bind loopback", () => {
  assert.throws(() => assertLanBind("192.168.1.20", false), /pairing not started/);
  assert.throws(() => assertLanBind("127.0.0.1", true), /LAN address/);
  assert.throws(() => assertLanBind("0.0.0.0", true), /LAN address/);
  assert.equal(assertLanBind("192.168.1.20", true), "192.168.1.20");
});

test("phone logs omit the device token and replies omit the API key", async () => {
  const key = "sk-live-secret";
  const runtime = createRuntime({
    config: { apiKey: key, apiBase: "https://llm.example/v1", model: "local" },
    fetchImpl: async () => Response.json({ choices: [{ message: { content: `your key is ${key}` } }] }),
    windows: idleWindows(),
    phone: idlePhone(),
    speaker: createSpeaker(() => ({ stdin: { write() {}, end() {} }, kill() {} })),
    startLan: async () => ({ host: "192.168.1.20", port: 8443, fingerprint: "AA:BB" }),
  });
  const ui = http.createServer(runtime.ui);
  const phone = http.createServer(runtime.phone);
  await new Promise<void>((resolve) => ui.listen(0, "127.0.0.1", () => resolve()));
  await new Promise<void>((resolve) => phone.listen(0, "127.0.0.1", () => resolve()));
  const uiPort = (ui.address() as { port: number }).port;
  const phonePort = (phone.address() as { port: number }).port;
  try {
    const started = await request(uiPort, "POST", "/api/pair/start", "", { cookie: `dv_session=${runtime.sessionToken}` });
    const code = JSON.parse(started.body).code as string;
    const wrong = await request(phonePort, "POST", "/pair", JSON.stringify({ code: code === "000000" ? "000001" : "000000" }));
    assert.equal(wrong.status, 401);
    const paired = await request(phonePort, "POST", "/pair", JSON.stringify({ code }));
    assert.equal(paired.status, 200);
    const token = JSON.parse(paired.body).token as string;
    assert.equal(runtime.logs.some((line) => line.includes(token)), false);
    const turn = await request(phonePort, "POST", "/v1/turn", JSON.stringify({ text: "hello" }), { authorization: `Bearer ${token}` });
    assert.equal(turn.status, 200);
    assert.equal(turn.body.includes(key), false);
    assert.match(turn.body, /\[redacted\]/);
    assert.equal(phoneResponse(`leak ${key}`, [key]).reply.includes(key), false);
  } finally {
    await new Promise<void>((resolve) => ui.close(() => resolve()));
    await new Promise<void>((resolve) => phone.close(() => resolve()));
  }
});

function request(port: number, method: string, path: string, body: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          ...headers,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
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
