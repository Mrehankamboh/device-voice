import assert from "node:assert/strict";

const base = "http://127.0.0.1:3040";

async function call(path: string, options: RequestInit = {}) {
  const response = await fetch(`${base}${path}`, options);
  const text = await response.text();
  const body = text ? JSON.parse(text) as Record<string, unknown> : {};
  return { status: response.status, body, allow: response.headers.get("access-control-allow-origin") };
}

async function main() {
  const email = `phase6-${Date.now()}@voice.local`;
  const created = await call("/auth/register", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://evil.example" },
    body: JSON.stringify({ email, name: "Phase", password: "phase6-pass" }),
  });
  assert.equal(created.status, 201);
  assert.notEqual(created.allow, "http://evil.example");
  const access = String(created.body.token || "");
  const refresh = String(created.body.refreshToken || "");
  assert.equal(access.split(".").length, 3);
  assert.notEqual(access, refresh);
  assert.equal(JSON.stringify(created.body).includes("passwordHash"), false);

  const me = await call("/users/me", { headers: { authorization: `Bearer ${access}` } });
  assert.equal(me.status, 200);
  assert.equal(me.body.email, email);
  assert.equal(me.body.passwordHash, undefined);

  const open = await call("/users/me");
  assert.equal(open.status, 401);

  const rotated = await call("/auth/refresh", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken: refresh }),
  });
  assert.equal(rotated.status, 201);
  const reused = await call("/auth/refresh", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken: refresh }),
  });
  assert.equal(reused.status, 401);

  const nextAccess = String(rotated.body.token || "");
  const settings = await call("/settings", { headers: { authorization: `Bearer ${nextAccess}` } });
  assert.equal(settings.status, 200);
  assert.equal(settings.body.sharePrompts, false);
  assert.match(String(settings.body.geminiNotice || ""), /Google/);

  const chat = await call("/ai/turn", {
    method: "POST",
    headers: { authorization: `Bearer ${nextAccess}`, "content-type": "application/json" },
    body: JSON.stringify({ text: "Tell me a short fact" }),
  });
  assert.equal(chat.status, 201);
  assert.match(String(chat.body.text || ""), /GEMINI_API_KEY/);
  assert.equal(JSON.stringify(chat.body).includes("AIza"), false);

  const cleared = await call("/history", { method: "DELETE", headers: { authorization: `Bearer ${nextAccess}` } });
  assert.equal(cleared.status, 200);

  const removed = await call("/users/me", {
    method: "DELETE",
    headers: { authorization: `Bearer ${nextAccess}`, "content-type": "application/json" },
    body: JSON.stringify({ password: "phase6-pass" }),
  });
  assert.equal(removed.status, 200);
  const gone = await call("/users/me", { headers: { authorization: `Bearer ${nextAccess}` } });
  assert.equal(gone.status, 401);

  const demo = await call("/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "demo@voice.local", password: "demo" }),
  });
  assert.equal(demo.status, 201);
  const user = demo.body.user as { email?: string };
  assert.equal(user.email, "demo@voice.local");
  console.log("security passed");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "security failed");
  process.exit(1);
});
