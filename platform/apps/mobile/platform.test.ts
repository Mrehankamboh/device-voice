import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { assertApiBase } from "./api.ts";
import { listeningDecision } from "./platform.ts";
import { wavFromPcm } from "./wav.ts";

const granted = { listeningEnabled: true, permission: "granted" as const, foregroundService: false, wakeModelInstalled: false };

test("development accepts the local backend and the Android emulator address", () => {
  assert.equal(assertApiBase("http://127.0.0.1:3040", "development"), "http://127.0.0.1:3040");
  assert.equal(assertApiBase("http://10.0.2.2:3040", "development"), "http://10.0.2.2:3040");
  assert.throws(() => assertApiBase("http://example.com", "development"), /127\.0\.0\.1/);
});

test("production requires HTTPS and rejects a Gemini key in the address", () => {
  assert.equal(assertApiBase("https://voice.example", "production"), "https://voice.example");
  assert.throws(() => assertApiBase("http://voice.example", "production"), /HTTPS/);
  assert.throws(() => assertApiBase("https://voice.example/?key=AIzaSecret", "production"), /Gemini/);
  assert.throws(() => assertApiBase("http://user:secret@127.0.0.1:3040", "development"), /password/);
});

test("iOS records only while the app is active and never arms a wake word", () => {
  const active = listeningDecision({ platform: "ios", appState: "active", ...granted });
  assert.equal(active.record, true);
  assert.equal(active.wake, false);
  const background = listeningDecision({ platform: "ios", appState: "background", ...granted, foregroundService: true, wakeModelInstalled: true });
  assert.equal(background.record, false);
  assert.equal(background.wake, false);
  assert.match(background.reason, /background/);
});

test("Android background listening requires the visible microphone service", () => {
  const closed = listeningDecision({ platform: "android", appState: "background", ...granted });
  assert.equal(closed.record, false);
  const service = listeningDecision({ platform: "android", appState: "background", ...granted, foregroundService: true });
  assert.equal(service.record, true);
  assert.equal(service.wake, false);
  const armed = listeningDecision({ platform: "android", appState: "active", ...granted, foregroundService: true, wakeModelInstalled: true });
  assert.equal(armed.wake, true);
  const denied = listeningDecision({ platform: "android", appState: "active", ...granted, permission: "denied" });
  assert.equal(denied.record, false);
});

test("a wav header is readable by a local transcriber", () => {
  const wav = wavFromPcm(new Int16Array([0, 1000, -1000]), 16000);
  assert.equal(Buffer.from(wav).subarray(0, 4).toString(), "RIFF");
  assert.equal(wav.byteLength, 44 + 6);
});

test("the phone source does not contain a Gemini key", () => {
  const root = __dirname;
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "dist") continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|js|json|kt|swift)$/.test(name)) files.push(path);
    }
  };
  walk(root);
  const secret = files.filter((path) => /AIza[0-9A-Za-z_-]{10,}|GEMINI_API_KEY\s*=\s*["'][^"']+/.test(readFileSync(path, "utf8")));
  assert.deepEqual(secret, []);
});
