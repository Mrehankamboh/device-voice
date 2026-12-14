const API = process.env.DESKTOP_API || "http://127.0.0.1:3040";

function assertLocal(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" || (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost")) {
    throw new Error("The desktop app only talks to the local backend.");
  }
}

assertLocal(API);

let token = "";
let refreshToken = "";

async function refresh() {
  if (!refreshToken) return false;
  const response = await fetch(`${API}/auth/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken }),
  });
  if (!response.ok) {
    token = "";
    refreshToken = "";
    return false;
  }
  const body = await response.json();
  token = body.token || "";
  refreshToken = body.refreshToken || "";
  return Boolean(token);
}

async function request(path, options = {}, retry = true) {
  const headers = { ...(options.headers || {}) };
  if (token) headers.authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(`${API}${path}`, { ...options, headers });
  } catch {
    throw new Error("The local backend is not reachable.");
  }
  if (response.status === 401 && retry && path !== "/auth/refresh" && await refresh()) return request(path, options, false);
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const error = new Error(body.message || "The local backend could not complete that request.");
    error.status = response.status;
    throw error;
  }
  return body;
}

async function login() {
  const body = await request("/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "demo@voice.local", password: "demo" }),
  });
  token = body.token;
  refreshToken = body.refreshToken || "";
  return body.user;
}

async function chat(text) {
  const body = await request("/ai/turn", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  return { say: body.text, source: body.source, conversationId: body.conversationId, confirm: body.confirm || null, clientAction: body.clientAction || null };
}

async function history(query = "") {
  const q = String(query || "").trim();
  return request(q ? `/history?q=${encodeURIComponent(q.slice(0, 80))}` : "/history");
}

async function memories() {
  return request("/memory");
}

async function addMemory(note) {
  return request("/memory", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note }) });
}

async function updateMemory(id, note) {
  return request(`/memory/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ note }) });
}

async function deleteMemory(id) {
  return request(`/memory/${id}`, { method: "DELETE" });
}

async function notes() {
  return request("/notes");
}

async function addNote(body) {
  return request("/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) });
}

async function updateNote(id, body) {
  return request(`/notes/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) });
}

async function deleteNote(id) {
  return request(`/notes/${id}`, { method: "DELETE" });
}

async function setLanguage(language) {
  return request("/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ language }) });
}

async function setSharing(enabled) {
  return request("/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ sharePrompts: enabled }) });
}

async function clearHistory() {
  return request("/history", { method: "DELETE" });
}

async function deleteAccount(password) {
  return request("/users/me", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
}

async function reminders() {
  const rows = await request("/reminders");
  const say = rows.length ? rows.map((item) => item.title).join(", ") : "No reminders.";
  return { say, source: "command", rows };
}

async function addReminder(title, dueAt) {
  await request("/reminders", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title, dueAt }),
  });
  return { say: `Reminder saved: ${title}.`, source: "command" };
}

async function setReminderDone(id, done) {
  return request(`/reminders/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ done }),
  });
}

async function transcribe(bytes) {
  const form = new FormData();
  form.set("audio", new Blob([bytes], { type: "audio/wav" }), "speech.wav");
  const response = await fetch(`${API}/voice/transcribe?language=en`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || "Speech could not be transcribed.");
  return body;
}

async function speak(text) {
  const response = await fetch(`${API}/voice/speak`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (response.status === 503) {
    const body = await response.json();
    return { engine: "windows", text, detail: body.message };
  }
  if (!response.ok) throw new Error("Piper could not speak that reply.");
  const audio = Buffer.from(await response.arrayBuffer());
  return { engine: "piper", audio: audio.toString("base64") };
}

async function voiceStatus() {
  return request("/voice/status");
}

async function me() {
  return request("/users/me");
}

module.exports = { login, chat, history, reminders, addReminder, setReminderDone, memories, addMemory, updateMemory, deleteMemory, notes, addNote, updateNote, deleteNote, setLanguage, setSharing, clearHistory, deleteAccount, transcribe, speak, voiceStatus, me, API };
