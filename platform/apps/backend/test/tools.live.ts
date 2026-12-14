import assert from "node:assert/strict";

const base = "http://127.0.0.1:3040";

async function login(email: string, password: string): Promise<string> {
  const response = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await response.json() as { token?: string; message?: string };
  assert.ok(response.ok, body.message || "login failed");
  return body.token || "";
}

async function send(token: string, path: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(`${base}${path}`, { ...options, headers });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  return { status: response.status, body };
}

async function turn(token: string, text: string) {
  const result = await send(token, "/ai/turn", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body as { text: string; confirm?: { id: string }; clientAction?: { type: string; name?: string } };
}

async function main() {
  const demo = await login("demo@voice.local", "demo");
  const other = await login("android-phase4@voice.local", "phase4-pass");
  const asked = await turn(demo, "remember that phase five prefers mint");
  assert.match(asked.text, /Save this memory/i);
  assert.ok(asked.confirm);
  const before = await send(demo, "/memory");
  assert.equal((before.body as { note: string }[]).some((item) => item.note.includes("phase five")), false);
  const saved = await turn(demo, "yes");
  assert.match(saved.text, /Saved/i);
  const secret = await turn(demo, "remember that my password is hunter2");
  assert.match(secret.text, /password/i);
  const posted = await send(demo, "/memory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "api key sk-live" }) });
  assert.equal(posted.status, 400);
  const note = await send(demo, "/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "phase five note" }) });
  assert.equal(note.status, 201);
  const notes = await send(demo, "/notes");
  assert.ok((notes.body as { body: string }[]).some((item) => item.body === "phase five note"));
  const found = await turn(demo, "search chats for phase five");
  assert.match(found.text, /phase five/i);
  const blocked = await turn(demo, "open cmd");
  assert.match(blocked.text, /not available/i);
  const app = await turn(demo, "open notepad");
  assert.equal(app.clientAction?.type, "open-app");
  assert.equal(app.clientAction?.name, "notepad");
  await turn(demo, "set language to urdu");
  const clock = await turn(demo, "what time is it");
  assert.match(clock.text, /Waqt/);
  await turn(demo, "set language to english");
  const isolated = await send(other, "/memory");
  assert.equal((isolated.body as { note: string }[]).some((item) => item.note.includes("phase five")), false);
  const rows = await send(demo, "/memory");
  const mine = (rows.body as { id: string; note: string }[]).find((item) => item.note.includes("phase five"));
  assert.ok(mine);
  await send(demo, `/memory/${mine.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: "phase five prefers tea" }) });
  await send(demo, `/memory/${mine.id}`, { method: "DELETE" });
  const noteRow = (notes.body as { id: string }[])[0];
  if (noteRow) await send(demo, `/notes/${noteRow.id}`, { method: "DELETE" });
  const lookup = await turn(demo, "search for the height of a standard doorway");
  assert.equal(/powershell|cmd\.exe/i.test(lookup.text), false);
  console.log("assistant tools passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
