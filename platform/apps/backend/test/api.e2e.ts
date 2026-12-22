import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { request as httpRequest } from "node:http";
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
  process.env.SESSION_SECRET = "e2e-only-secret-0123456789abcdef0123456789abcdef";
  process.env.GEMINI_API_KEY = "";
  process.env.LOCAL_AI_URL = "";
  process.env.PORT = "3041";
  // Blank, not deleted: Nest config fills in missing keys from apps/backend/.env, which may point at real binaries.
  for (const key of ["WHISPER_BIN", "WHISPER_MODEL", "PIPER_BIN", "PIPER_MODEL", "CORS_ORIGINS", "LOCAL_AI_MODEL"]) process.env[key] = "";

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
  // The API refuses to start with the .env.example placeholder secret, with a clear message.
  const refused = spawnSync(process.execPath, ["dist/main.js"], {
    cwd: backend,
    env: { ...process.env, SESSION_SECRET: "replace-with-a-long-local-secret", PORT: "3049" },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /did not start\. SESSION_SECRET is still the example placeholder/);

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
  // Nest, Prisma and Swagger can take a while on a cold Windows start.
  for (let attempt = 0; attempt < 160; attempt += 1) {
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

/** Raw request so the Host header can be set to something a browser would send after DNS rebinding. */
function rawGet(path: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port: 3041, path, method: "GET", headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end();
  });
}

async function json<T>(response: Response): Promise<T> {
  return await response.json() as T;
}

async function exercise() {
  assert.equal(await rawGet("/health", "evil.example:3041"), 403);
  assert.equal(await rawGet("/health", "127.0.0.1:3041"), 200);
  assert.equal(await rawGet("/health", "localhost:3041"), 200);
  assert.equal(await rawGet("/health", "10.0.2.2:3041"), 200);
  assert.equal(await rawGet("/socket.io/?EIO=4&transport=polling", "evil.example:3041"), 403);
  assert.equal(await rawGet("/socket.io/?EIO=4&transport=polling", "127.0.0.1:3041"), 200);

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
  assert.equal(registered.status, 400, "new accounts need an 8-character password");
  const created = await fetch(`${api}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: " Rehan@Voice.Local ", name: "Rehan", password: "demo-pass-1" }),
  });
  assert.equal(created.status, 201);
  const session = await created.json() as { token: string; refreshToken: string; user: { email: string } };
  assert.equal(session.user.email, "rehan@voice.local");
  const upper = await fetch(`${api}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "REHAN@voice.local", password: "demo-pass-1" }),
  });
  assert.equal(upper.status, 201, "sign-in ignores email case");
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

  // Confirming carries the id of the action that was shown.
  const asked = await json<{ confirm?: { id: string } }>(await fetch(`${api}/ai/turn`, { method: "POST", headers, body: JSON.stringify({ text: "remember that I like green tea" }) }));
  assert.ok(asked.confirm?.id);
  const wrong = await json<{ text: string }>(await fetch(`${api}/ai/turn`, { method: "POST", headers, body: JSON.stringify({ text: "yes", confirmId: "not-the-id" }) }));
  assert.match(wrong.text, /nothing/i);
  const confirmed = await json<{ text: string }>(await fetch(`${api}/ai/turn`, { method: "POST", headers, body: JSON.stringify({ text: "yes", confirmId: asked.confirm?.id }) }));
  assert.match(confirmed.text, /Saved/);

  const blocked = await fetch(`${api}/settings`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ model: "gemini-4-carbon" }),
  });
  assert.equal(blocked.status, 400);

  const memory = await fetch(`${api}/memory`, { method: "POST", headers, body: JSON.stringify({ note: "Short answers." }) });
  assert.equal(memory.status, 201);
  const tooLong = await fetch(`${api}/memory`, { method: "POST", headers, body: JSON.stringify({ note: "a".repeat(501) }) });
  assert.equal(tooLong.status, 400);
  const allMemories = await json<unknown[]>(await fetch(`${api}/memory`, { headers }));
  assert.equal(allMemories.length, 2);
  const firstPage = await json<{ id: string }[]>(await fetch(`${api}/memory?limit=1`, { headers }));
  assert.equal(firstPage.length, 1);
  const secondPage = await json<{ id: string }[]>(await fetch(`${api}/memory?limit=1&cursor=${firstPage[0].id}`, { headers }));
  assert.equal(secondPage.length, 1);
  assert.notEqual(secondPage[0].id, firstPage[0].id);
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
    // Sent at once, before the server has finished checking the token: it must wait, not be dropped.
    socket.emit("chat:turn", { text: "a".repeat(401) });
    socket.on("chat:error", (payload: { message: string }) => {
      try {
        assert.match(payload.message, /400 characters/);
        socket.emit("chat:turn", { text: "what time is it" });
      } catch (error) {
        socket.close();
        reject(error);
      }
    });
    socket.on("chat:done", (payload: { source: string; text: string }) => {
      try {
        assert.equal(payload.source, "command");
        assert.match(payload.text, /It is/);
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
  // Logout revokes the refresh token it is given.
  const loggedOut = await fetch(`${api}/auth/logout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: session.refreshToken }) });
  assert.equal(loggedOut.status, 201);
  const afterLogout = await fetch(`${api}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: session.refreshToken }) });
  assert.equal(afterLogout.status, 401);

  // Two refreshes with the same token at once: one wins, the other gets 401, never 500.
  const other = await json<{ refreshToken: string }>(await fetch(`${api}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "rehan@voice.local", password: "demo-pass-1" }),
  }));
  const refreshOnce = () => fetch(`${api}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: other.refreshToken }) });
  const statuses = (await Promise.all([refreshOnce(), refreshOnce()])).map((response) => response.status).sort();
  assert.deepEqual(statuses, [201, 401]);

  console.log("local api checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
