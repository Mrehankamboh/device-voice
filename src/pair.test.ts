import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { phoneResponse } from "./pair/http.js";
import { lanAddress } from "./pair/lan.js";
import { DEVICE_TOKEN_TTL_MS, PAIR_MAX_MISSES, assertLanBind, createPairing } from "./pair/store.js";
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

test("five wrong codes cancel the pairing, and device tokens expire or can be revoked", () => {
  let now = 1_000;
  const pairing = createPairing(() => now);
  const code = pairing.start();
  const wrong = code === "000000" ? "000001" : "000000";
  for (let i = 1; i < PAIR_MAX_MISSES; i += 1) assert.throws(() => pairing.redeem(wrong), /wrong code/);
  assert.throws(() => pairing.redeem(wrong), /too many attempts/);
  assert.equal(pairing.isPending(), false);
  assert.throws(() => pairing.redeem(code), /no pairing/);
  assert.throws(() => pairing.redeem("12345678901234567890"), /no pairing/);
  const again = pairing.start();
  assert.throws(() => pairing.redeem(`${again}0`), /wrong code/);
  const token = pairing.redeem(again);
  assert.equal(pairing.verify(token), true);
  assert.equal(pairing.devices(), 1);
  now += DEVICE_TOKEN_TTL_MS + 1;
  assert.equal(pairing.verify(token), false);
  assert.equal(pairing.devices(), 0);
  const third = pairing.start();
  const kept = pairing.redeem(third);
  pairing.revokeAll();
  assert.equal(pairing.verify(kept), false);
});

test("the phone listener refuses browsers and closes when pairing ends without a phone", async () => {
  let stopped = 0;
  const runtime = createRuntime({
    config: { apiKey: undefined, apiBase: "", model: "" },
    windows: idleWindows(),
    phone: idlePhone(),
    speaker: createSpeaker(() => ({ stdin: { write() {}, end() {} }, kill() {} })),
    startLan: async () => ({ host: "192.168.1.20", port: 8443, fingerprint: "AA:BB" }),
    stopLan: async () => {
      stopped += 1;
    },
  });
  const ui = http.createServer(runtime.ui);
  const phone = http.createServer(runtime.phone);
  await new Promise<void>((resolve) => ui.listen(0, "127.0.0.1", () => resolve()));
  await new Promise<void>((resolve) => phone.listen(0, "127.0.0.1", () => resolve()));
  const uiPort = (ui.address() as { port: number }).port;
  const phonePort = (phone.address() as { port: number }).port;
  const cookie = `dv_session=${runtime.sessionToken}`;
  try {
    const started = await request(uiPort, "POST", "/api/pair/start", "", { cookie });
    const code = JSON.parse(started.body).code as string;
    const body = JSON.stringify({ code });
    assert.equal((await request(phonePort, "POST", "/pair", body, { origin: "http://evil.example" })).status, 403);
    assert.equal((await request(phonePort, "POST", "/pair", body, { host: "evil.example" })).status, 403);
    assert.equal((await request(phonePort, "POST", "/pair", body, { "content-type": "text/plain" })).status, 415);
    const wrong = JSON.stringify({ code: code === "000000" ? "000001" : "000000" });
    for (let i = 1; i < PAIR_MAX_MISSES; i += 1) assert.equal((await request(phonePort, "POST", "/pair", wrong)).status, 401);
    assert.equal(stopped, 0);
    assert.equal((await request(phonePort, "POST", "/pair", wrong)).status, 429);
    assert.equal(stopped, 1);
    assert.equal((await request(phonePort, "POST", "/pair", body)).status, 401);
    const next = JSON.parse((await request(uiPort, "POST", "/api/pair/start", "", { cookie })).body).code as string;
    const paired = await request(phonePort, "POST", "/pair", JSON.stringify({ code: next }));
    assert.equal(paired.status, 200);
    const token = JSON.parse(paired.body).token as string;
    assert.equal((await request(uiPort, "POST", "/api/pair/revoke", "", { cookie })).status, 200);
    assert.equal(stopped, 2);
    const refused = await request(phonePort, "POST", "/v1/turn", JSON.stringify({ text: "hello" }), { authorization: `Bearer ${token}` });
    assert.equal(refused.status, 401);
  } finally {
    await new Promise<void>((resolve) => ui.close(() => resolve()));
    await new Promise<void>((resolve) => phone.close(() => resolve()));
  }
});

test("the LAN address prefers a home network adapter over virtual ones", () => {
  const entry = (address: string) => [{ address, family: "IPv4", internal: false }];
  assert.equal(
    lanAddress({
      "vEthernet (WSL)": entry("172.20.80.1"),
      "VirtualBox Host-Only Network": entry("192.168.56.1"),
      "Wi-Fi": entry("192.168.1.42"),
      Loopback: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    }),
    "192.168.1.42",
  );
  assert.equal(lanAddress({ "vEthernet (Default Switch)": entry("172.17.0.1"), Ethernet: entry("10.0.0.7") }), "10.0.0.7");
  assert.equal(lanAddress({ "vEthernet (Default Switch)": entry("172.17.0.1") }), "172.17.0.1");
  assert.equal(lanAddress({}), null);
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
          "content-type": "application/json",
          ...headers,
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
