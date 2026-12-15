const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { commandNames } = require("./registry.cjs");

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

let commandCache = { at: 0, names: [] };

function commandList() {
  if (commandCache.names.length === 0 || Date.now() - commandCache.at > 5 * 60 * 1000) {
    commandCache = { at: Date.now(), names: commandNames() };
  }
  return commandCache.names;
}

function writeCommandFile() {
  const file = path.join(os.tmpdir(), `voice-commands-${Date.now()}.txt`);
  const body = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from(commandList().join("\r\n"), "utf16le"),
  ]);
  fs.writeFileSync(file, body);
  return file;
}

function recognizerCommand(inputLine) {
  return [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Speech",
    "$list = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())",
    "$info = $list | Where-Object { $_.Culture.Name -eq 'en-US' } | Select-Object -First 1",
    "if (-not $info) { $info = $list | Select-Object -First 1 }",
    "if (-not $info) { throw 'Windows has no speech recognizer installed.' }",
    "$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine $info",
    "try {",
    "  try { $engine.UpdateRecognizerSetting('CFGConfidenceRejectionThreshold', [int]15) } catch {}",
    "  $names = @()",
    "  if ($env:VOICE_COMMANDS -and (Test-Path -LiteralPath $env:VOICE_COMMANDS)) {",
    "    $names = @(Get-Content -LiteralPath $env:VOICE_COMMANDS -Encoding Unicode | ForEach-Object { $_.Trim().TrimStart([char]0xFEFF) } | Where-Object { $_ })",
    "  }",
    "  if ($names.Count -gt 0) {",
    "    try {",
    "      $choices = New-Object System.Speech.Recognition.Choices",
    "      foreach ($name in $names) { [void]$choices.Add($name) }",
    "      $verbs = New-Object System.Speech.Recognition.Choices",
    "      [void]$verbs.Add('open')",
    "      [void]$verbs.Add('launch')",
    "      [void]$verbs.Add('start')",
    "      $builder = New-Object System.Speech.Recognition.GrammarBuilder",
    "      $builder.Culture = $info.Culture",
    "      [void]$builder.Append((New-Object System.Speech.Recognition.SemanticResultKey('verb', $verbs)))",
    "      [void]$builder.Append((New-Object System.Speech.Recognition.SemanticResultKey('name', $choices)))",
    "      $commands = New-Object System.Speech.Recognition.Grammar($builder)",
    "      $commands.Name = 'commands'",
    "      $commands.Priority = 10",
    "      $engine.LoadGrammar($commands)",
    "    } catch { [Console]::Error.WriteLine($_.Exception.Message) }",
    "  }",
    "  $dictation = New-Object System.Speech.Recognition.DictationGrammar",
    "  $dictation.Name = 'dictation'",
    "  $engine.LoadGrammar($dictation)",
    "  $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(8)",
    "  $engine.BabbleTimeout = [TimeSpan]::FromSeconds(6)",
    "  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(2200)",
    `  ${inputLine}`,
    "  $result = $engine.Recognize()",
    "  $picked = $result",
    "  if ($result -and $result.Grammar -and $result.Grammar.Name -ne 'commands' -and $result.Alternates) {",
    "    foreach ($alt in $result.Alternates) {",
    "      if ($alt.Grammar -and $alt.Grammar.Name -eq 'commands' -and $alt.Confidence -ge 0.5) { $picked = $alt; break }",
    "    }",
    "  }",
    "  $text = ''",
    "  if ($picked -and $picked.Grammar -and $picked.Grammar.Name -eq 'commands') {",
    "    $name = ''",
    "    if ($picked.Semantics -and $picked.Semantics['name'] -and $picked.Semantics['name'].Value) { $name = [string]$picked.Semantics['name'].Value }",
    "    if ([string]::IsNullOrWhiteSpace($name) -and $picked.Text) { $name = ($picked.Text -replace '^(?i)(open|launch|start)\\s+', '').Trim() }",
    "    if (-not [string]::IsNullOrWhiteSpace($name)) { $text = 'open ' + $name.Trim() }",
    "  } elseif ($picked -and -not [string]::IsNullOrWhiteSpace($picked.Text)) { $text = $picked.Text.Trim() }",
    "  $text",
    "} finally { if ($engine) { $engine.Dispose() } }",
  ].join("\n");
}

function runRecognizer(command, env) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
      shell: false,
      windowsHide: true,
      ...(env ? { env } : {}),
    });
    listenChild = child;
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      if (!child.killed) child.kill();
    }, 20000);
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

function windowsListen() {
  const commands = writeCommandFile();
  return runRecognizer(recognizerCommand("$engine.SetInputToDefaultAudioDevice()"), {
    ...process.env,
    VOICE_COMMANDS: commands,
  }).finally(() => fs.rmSync(commands, { force: true }));
}

function localModelPaths() {
  const dir = path.resolve(__dirname, "..", "..", "..", "..", "models", "whisper");
  const candidates = [
    path.join(dir, "whisper-cli.exe"),
    path.join(dir, "main.exe"),
    path.join(dir, "bin", "Release", "whisper-cli.exe"),
    path.join(dir, "bin", "Release", "main.exe"),
  ];
  const binName = candidates.find((file) => fs.existsSync(file)) || "";
  const bin = process.env.WHISPER_BIN && fs.existsSync(process.env.WHISPER_BIN) ? process.env.WHISPER_BIN : binName;
  const modelFile = path.join(dir, "ggml-base.en.bin");
  const model = process.env.WHISPER_MODEL && fs.existsSync(process.env.WHISPER_MODEL) ? process.env.WHISPER_MODEL : modelFile;
  return { bin, model: fs.existsSync(model) ? model : "" };
}

function whisperHear(bytes) {
  const { bin, model } = localModelPaths();
  if (!bin || !model) return windowsHear(bytes);
  const file = path.join(os.tmpdir(), `voice-${Date.now()}.wav`);
  fs.writeFileSync(file, Buffer.from(bytes));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["-m", model, "-f", file, "-l", "en", "-t", "4", "--no-timestamps"], {
      cwd: path.dirname(bin),
      shell: false,
      windowsHide: true,
    });
    listenChild = child;
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      if (!child.killed) child.kill();
    }, 45000);
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (listenChild === child) listenChild = null;
      fs.rmSync(file, { force: true });
      const text = out.replace(/\[BLANK_AUDIO\]/gi, "").replace(/\s+/g, " ").trim();
      if (code !== 0 && code !== null) {
        windowsHear(bytes).then(resolve, reject);
        return;
      }
      resolve(text);
    });
  });
}

function windowsHear(bytes) {
  const file = path.join(os.tmpdir(), `voice-${Date.now()}.wav`);
  const commands = writeCommandFile();
  fs.writeFileSync(file, Buffer.from(bytes));
  return runRecognizer(
    recognizerCommand("$engine.SetInputToWaveFile($env:VOICE_WAV)"),
    { ...process.env, VOICE_WAV: file, VOICE_COMMANDS: commands },
  ).finally(() => {
    fs.rmSync(file, { force: true });
    fs.rmSync(commands, { force: true });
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
  try {
    const response = await fetch(`${API}/voice/speak`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!response.ok) return { engine: "windows", text };
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length < 44) return { engine: "windows", text };
    return { engine: "piper", audio: audio.toString("base64") };
  } catch {
    return { engine: "windows", text };
  }
}

async function voiceStatus() {
  return request("/voice/status");
}

async function me() {
  return request("/users/me");
}

module.exports = { login, chat, history, reminders, addReminder, setReminderDone, memories, addMemory, updateMemory, deleteMemory, notes, addNote, updateNote, deleteNote, setLanguage, setSharing, clearHistory, deleteAccount, transcribe, listen: windowsListen, hear: whisperHear, cancelListen, speak, voiceStatus, me, API };
