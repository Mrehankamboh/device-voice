import assert from "node:assert/strict";

const base = "http://127.0.0.1:3040";

async function call(path: string, token = "", options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(`${base}${path}`, { ...options, headers });
  const text = await response.text();
  const json = text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text;
  return { status: response.status, json };
}

async function main() {
  const health = await call("/health");
  assert.equal(health.status, 200);
  assert.equal(health.json.database, "up");

  const docs = await call("/docs");
  assert.equal(docs.status, 200);
  assert.match(String(docs.json), /swagger/i);

  const spec = await call("/docs-json");
  assert.equal(spec.status, 200);
  assert.equal(spec.json.openapi.startsWith("3."), true);
  assert.equal(JSON.stringify(spec.json).includes("AIza"), false);

  const login = await call("/auth/login", "", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "demo@voice.local", password: "demo" }),
  });
  assert.equal(login.status, 201);
  const token = String(login.json.token || "");
  assert.equal(token.split(".").length, 3);

  const me = await call("/users/me", token);
  assert.equal(me.status, 200);
  assert.equal(me.json.email, "demo@voice.local");
  assert.equal(me.json.passwordHash, undefined);

  const settings = await call("/settings", token);
  assert.equal(settings.status, 200);
  assert.equal(typeof settings.json.sharePrompts, "boolean");
  assert.match(String(settings.json.geminiNotice), /Google/);

  const voice = await call("/voice/status", token);
  assert.equal(voice.status, 200);
  assert.equal(voice.json.whisper, false);
  assert.equal(voice.json.piper, false);

  const time = await call("/ai/turn", token, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "what time is it" }),
  });
  assert.equal(time.status, 201);
  assert.match(String(time.json.text), /It is/);

  const fact = await call("/ai/turn", token, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "Tell me a short fact" }),
  });
  assert.equal(fact.status, 201);
  assert.match(String(fact.json.text), /GEMINI_API_KEY/);

  const parsed = await call("/commands/parse", token, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "open cmd" }),
  });
  assert.equal(parsed.status, 201);
  assert.equal(parsed.json.executed, false);

  const note = await call("/notes", token, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body: "phase 7 note" }),
  });
  assert.equal(note.status, 201);
  const notes = await call("/notes", token);
  assert.equal(notes.status, 200);
  assert.ok(notes.json.some((item: { id: string }) => item.id === note.json.id));
  const removedNote = await call(`/notes/${note.json.id}`, token, { method: "DELETE" });
  assert.equal(removedNote.status, 200);

  const memory = await call("/memory", token, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ note: "phase 7 likes quiet tests" }),
  });
  assert.equal(memory.status, 201);
  const memories = await call("/memory", token);
  assert.ok(memories.json.some((item: { id: string }) => item.id === memory.json.id));
  assert.equal((await call(`/memory/${memory.json.id}`, token, { method: "DELETE" })).status, 200);

  const due = new Date(Date.now() + 3_600_000).toISOString();
  const reminder = await call("/reminders", token, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "phase 7 reminder", dueAt: due }),
  });
  assert.equal(reminder.status, 201);
  const reminders = await call("/reminders", token);
  assert.ok(reminders.json.some((item: { id: string }) => item.id === reminder.json.id));
  assert.equal((await call(`/reminders/${reminder.json.id}`, token, { method: "DELETE" })).status, 200);

  const history = await call("/history", token);
  assert.equal(history.status, 200);
  assert.ok(Array.isArray(history.json));

  const devices = await call("/devices", token);
  assert.equal(devices.status, 200);
  console.log("phase 7 api passed");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "phase 7 api failed");
  process.exit(1);
});
