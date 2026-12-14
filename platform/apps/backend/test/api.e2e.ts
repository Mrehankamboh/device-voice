import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { io } from "socket.io-client";

const port = 5434;
const api = "http://127.0.0.1:3041";
const logs: string[] = [];
const databaseDir = mkdtempSync(join(tmpdir(), "voice-pg-"));

async function main() {
  const pg = new EmbeddedPostgres({
    databaseDir,
    port,
    user: "voice",
    password: "voice",
    persistent: false,
    postgresFlags: ["-c", "listen_addresses=127.0.0.1"],
    onLog: (message) => {
      logs.push(message);
    },
    onError: (message) => {
      logs.push(String(message));
    },
  });
  await pg.initialise();
  try {
    await pg.start();
  } catch (error) {
    throw new Error(logs.join("") || (error instanceof Error ? error.message : "Postgres exited before it was ready."));
  }
  try {
    await pg.createDatabase("voice");
  } catch (error) {
    if (!String(error).includes("already exists")) throw error;
  }
  process.env.DATABASE_URL = `postgresql://voice:voice@127.0.0.1:${port}/voice?schema=public`;
  process.env.SESSION_SECRET = "local-test-secret";
  process.env.GEMINI_API_KEY = "";
  process.env.LOCAL_AI_URL = "";
  process.env.PORT = "3041";
  delete process.env.WHISPER_BIN;
  delete process.env.PIPER_BIN;

  execFileSync(process.execPath, [join(__dirname, "../../../node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    cwd: join(__dirname, ".."),
    env: process.env,
    stdio: "inherit",
  });

  const backend = join(__dirname, "..");
  execFileSync(process.execPath, [join(__dirname, "../../../node_modules/typescript/lib/tsc.js"), "-p", "tsconfig.json"], {
    cwd: backend,
    stdio: "inherit",
  });
  const server = spawn(process.execPath, ["dist/main.js"], { cwd: backend, env: process.env, stdio: "inherit" });
  try {
    await waitForHealth();
    await exercise();
  } finally {
    server.kill();
    await Promise.race([
      pg.stop().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
  }
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${api}/health`);
      if (response.status === 200) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The local server did not become ready.");
}

async function exercise() {
  const health = await fetch(`${api}/health`);
  const healthText = await health.text();
  assert.equal(health.status, 200, healthText);
  const locked = await fetch(`${api}/users/me`);
  assert.equal(locked.status, 401);

  const registered = await fetch(`${api}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "rehan@voice.local", name: "Rehan", password: "demo" }),
  });
  assert.equal(registered.status, 201);
  const session = await registered.json() as { token: string; user: { email: string } };
  assert.equal(session.user.email, "rehan@voice.local");
  const headers = { "content-type": "application/json", authorization: `Bearer ${session.token}` };

  const time = await fetch(`${api}/ai/turn`, { method: "POST", headers, body: JSON.stringify({ text: "what time is it" }) });
  const timeBody = await time.json() as { source: string; text: string };
  assert.equal(time.status, 201);
  assert.equal(timeBody.source, "command");
  assert.match(timeBody.text, /It is/);

  const chat = await fetch(`${api}/ai/turn`, { method: "POST", headers, body: JSON.stringify({ text: "Tell me a short fact" }) });
  const chatBody = await chat.json() as { source: string; text: string };
  assert.equal(chatBody.source, "unavailable");
  assert.match(chatBody.text, /GEMINI_API_KEY/);
  assert.equal(JSON.stringify(chatBody).includes("AIza"), false);

  const blocked = await fetch(`${api}/settings`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ model: "gemini-4-carbon" }),
  });
  assert.equal(blocked.status, 400);

  const memory = await fetch(`${api}/memory`, { method: "POST", headers, body: JSON.stringify({ note: "Short answers." }) });
  assert.equal(memory.status, 201);
  const reminder = await fetch(`${api}/reminders`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "Call", dueAt: "2026-12-15T09:00:00.000Z" }),
  });
  assert.equal(reminder.status, 201);
  const device = await fetch(`${api}/devices`, { method: "POST", headers, body: JSON.stringify({ platform: "windows", name: "Desk" }) });
  assert.equal(device.status, 201);
  const history = await fetch(`${api}/history`, { headers });
  const historyBody = await history.json() as unknown[];
  assert.ok(historyBody.length >= 1);

  const voice = await fetch(`${api}/voice/status`, { headers });
  const voiceBody = await voice.json() as { whisper: boolean; piper: boolean; mic: string };
  assert.equal(voiceBody.whisper, false);
  assert.equal(voiceBody.piper, false);
  assert.equal(voiceBody.mic, "prompt");
  const speech = await fetch(`${api}/voice/speak`, { method: "POST", headers, body: JSON.stringify({ text: "Hello" }) });
  assert.equal(speech.status, 503);

  const form = new FormData();
  form.set("audio", new Blob([Buffer.from("RIFF")], { type: "audio/wav" }), "speech.wav");
  const transcribed = await fetch(`${api}/voice/transcribe?language=ur`, { method: "POST", headers: { authorization: `Bearer ${session.token}` }, body: form });
  assert.equal(transcribed.status, 503);

  await new Promise<void>((resolve, reject) => {
    const socket = io(api, { auth: { token: session.token }, transports: ["websocket"] });
    socket.on("connect_error", reject);
    socket.on("connect", () => socket.emit("chat:turn", { text: "who are you" }));
    socket.on("chat:done", (payload: { source: string; text: string }) => {
      try {
        assert.equal(payload.source, "command");
        assert.match(payload.text, /Voice/);
        socket.emit("voice:interrupt");
      } catch (error) {
        socket.close();
        reject(error);
      }
    });
    socket.on("voice:state", (payload: { state: string }) => {
      try {
        assert.equal(payload.state, "interrupted");
        socket.close();
        resolve();
      } catch (error) {
        socket.close();
        reject(error);
      }
    });
  });
  console.log("local api checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
