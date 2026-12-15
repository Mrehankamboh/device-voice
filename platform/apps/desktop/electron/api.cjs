const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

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

let listenChild = null;

function cancelListen() {
  const child = listenChild;
  listenChild = null;
  if (child && !child.killed) child.kill();
}

function windowsListen() {
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Speech",
    "$list = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())",
    "$info = $list | Where-Object { $_.Culture.Name -eq 'en-US' } | Select-Object -First 1",
    "if (-not $info) { $info = $list | Select-Object -First 1 }",
    "if (-not $info) { throw 'Windows has no speech recognizer installed.' }",
    "$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine $info",
    "try {",
    "  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))",
    "  $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(6)",
    "  $engine.BabbleTimeout = [TimeSpan]::FromSeconds(4)",
    "  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(900)",
    "  $engine.SetInputToDefaultAudioDevice()",
    "  $result = $engine.Recognize()",
    "  if ($null -eq $result -or $result.Confidence -lt 0.2 -or [string]::IsNullOrWhiteSpace($result.Text)) { '' }",
    "  else { $result.Text.Trim() }",
    "} finally { if ($engine) { $engine.Dispose() } }",
  ].join("\n");
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
      shell: false,
      windowsHide: true,
    });
    listenChild = child;
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      if (!child.killed) child.kill();
    }, 15000);
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (listenChild === child) listenChild = null;
      if (code !== 0 && code !== null) {
        const detail = err.replace(/\s+/g, " ");
        const friendly = /no speech recognizer/i.test(detail)
          ? "Windows has no speech recognizer. Settings, Time & language, Speech, then add English."
          : "Windows could not hear the microphone. Click the mic and speak a short English sentence, then pause.";
        reject(new Error(friendly));
        return;
      }
      resolve(out.trim());
    });
  });
}

function windowsHear(bytes) {
  const file = path.join(os.tmpdir(), `voice-${Date.now()}.wav`);
  fs.writeFileSync(file, Buffer.from(bytes));
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Speech",
    "$list = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())",
    "$info = $list | Where-Object { $_.Culture.Name -eq 'en-US' } | Select-Object -First 1",
    "if (-not $info) { $info = $list | Select-Object -First 1 }",
    "if (-not $info) { throw 'Windows has no speech recognizer installed.' }",
    "$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine $info",
    "try {",
    "  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(700)",
    "  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))",
    "  $engine.SetInputToWaveFile($env:VOICE_WAV)",
    "  $result = $engine.Recognize()",
    "  if ($null -eq $result -or $result.Confidence -lt 0.35 -or [string]::IsNullOrWhiteSpace($result.Text)) { '' }",
    "  else { $result.Text.Trim() }",
    "} finally { if ($engine) { $engine.Dispose() } }",
  ].join("\n");
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
      shell: false,
      windowsHide: true,
      env: { ...process.env, VOICE_WAV: file },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("close", (code) => {
      fs.rmSync(file, { force: true });
      if (code !== 0) {
        const detail = err.replace(/\s+/g, " ");
        const friendly = /no speech recognizer/i.test(detail)
          ? "Windows has no speech recognizer. Settings, Time & language, Speech, then add English."
          : "Windows could not hear that recording. Speak a short English sentence, then pause.";
        reject(new Error(friendly));
        return;
      }
      else resolve(out.trim());
    });
  });
}

async function transcribe(bytes) {
  await request("/voice/microphone", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: "granted" }),
  });
  const form = new FormData();
  form.set("audio", new Blob([bytes], { type: "audio/wav" }), "speech.wav");
  const response = await fetch(`${API}/voice/transcribe?language=en`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
  const body = await response.json();
  if (response.ok) return body;
  if (response.status === 503 && /whisper\.cpp/i.test(body.message || "")) {
    const text = await windowsHear(bytes);
    return { text, engine: "windows" };
  }
  throw new Error(body.message || "Speech could not be transcribed.");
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

module.exports = { login, chat, history, reminders, addReminder, setReminderDone, memories, addMemory, updateMemory, deleteMemory, notes, addNote, updateNote, deleteNote, setLanguage, setSharing, clearHistory, deleteAccount, transcribe, listen: windowsListen, cancelListen, speak, voiceStatus, me, API };
