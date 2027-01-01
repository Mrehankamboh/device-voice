const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { commandNames } = require("./registry.cjs");
const { romanize } = require("./roman.cjs");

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
  try {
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
  } catch {
    return false;
  }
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
  if (response.status === 401 && retry && path !== "/auth/refresh" && path !== "/auth/login") {
    let signInError = null;
    const signedIn = (await refresh()) || (await login().then(() => true).catch((error) => {
      signInError = error;
      return false;
    }));
    if (signedIn) return request(path, options, false);
    if (signInError) throw signInError;
  }
  const text = await response.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { message: "The local backend sent a reply that could not be read." };
  }
  if (!response.ok) {
    const error = new Error(body.message || "The local backend could not complete that request.");
    error.status = response.status;
    throw error;
  }
  return body;
}

// The desktop window signs in to the local sample account (demo@voice.local).
async function login() {
  let body;
  try {
    body = await request("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "demo@voice.local", password: "demo" }),
    });
  } catch (error) {
    token = "";
    refreshToken = "";
    if (String(error && error.message).includes("not reachable")) throw error;
    const signIn = new Error("Signed out: the sample account demo@voice.local could not sign in. If it was deleted, run \"npm run seed -w @voice/backend\" from platform, then press Refresh.");
    signIn.status = error && error.status;
    throw signIn;
  }
  if (!body || !body.token) throw new Error("Signed out: the local backend did not return a session.");
  token = body.token;
  refreshToken = body.refreshToken || "";
  return body.user;
}

let conversationId = "";

async function activeConversation() {
  if (conversationId) return conversationId;
  try {
    const rows = await history();
    if (Array.isArray(rows) && rows[0] && rows[0].id) conversationId = rows[0].id;
  } catch {
    // A new conversation starts when the backend answers.
  }
  return conversationId;
}

async function chat(text) {
  const current = await activeConversation();
  const body = await request("/ai/turn", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, ...(current ? { conversationId: current } : {}) }),
  });
  if (body.conversationId) conversationId = body.conversationId;
  return { say: body.text, source: body.source, conversationId: body.conversationId, confirm: body.confirm || null, clientAction: body.clientAction || null };
}

async function conversation(id) {
  return request(`/history/${encodeURIComponent(id)}`);
}

async function remember(userText, assistantText) {
  const current = await activeConversation();
  const body = await request("/history/note", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      userText: String(userText).slice(0, 400),
      assistantText: String(assistantText).slice(0, 400),
      ...(current ? { conversationId: current } : {}),
    }),
  });
  if (body.conversationId) conversationId = body.conversationId;
  return body;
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
  const saved = await request("/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ language }) });
  // The next command is heard in the new language at once.
  hearLanguageCache = { at: 0, value: "auto" };
  return saved;
}

async function getSettings() {
  return request("/settings");
}

async function setSharing(enabled) {
  return request("/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ sharePrompts: enabled }) });
}

async function clearHistory() {
  conversationId = "";
  return request("/history", { method: "DELETE" });
}

async function deleteAccount(password) {
  const result = await request("/users/me", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
  token = "";
  refreshToken = "";
  conversationId = "";
  return result;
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
  if (hearAbort) {
    hearAbort.abort();
    hearAbort = null;
  }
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
    "  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(700)",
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

// Which engine hears speech (and Hey Nova): the local whisper server or CLI, else Windows.
function hearEngine() {
  const { bin, server, model } = localModelPaths();
  if (model && server) return "whisper-server";
  if (model && bin) return "whisper-cli";
  return "windows";
}

function localModelPaths() {
  const dirs = [
    path.resolve(__dirname, "..", "..", "..", "..", "models", "whisper"),
    path.resolve(path.dirname(process.execPath), "..", "..", "..", "..", "..", "models", "whisper"),
  ];
  const dir = dirs.find((folder) => fs.existsSync(path.join(folder, "ggml-tiny.bin")) || fs.existsSync(path.join(folder, "ggml-base.bin")) || fs.existsSync(path.join(folder, "ggml-base.en.bin"))) || dirs[0];
  const candidates = [
    path.join(dir, "whisper-cli.exe"),
    path.join(dir, "main.exe"),
    path.join(dir, "bin", "Release", "whisper-cli.exe"),
    path.join(dir, "bin", "Release", "main.exe"),
  ];
  const binName = candidates.find((file) => fs.existsSync(file)) || "";
  const bin = process.env.WHISPER_BIN && fs.existsSync(process.env.WHISPER_BIN) ? process.env.WHISPER_BIN : binName;
  const serverCandidates = [
    path.join(dir, "whisper-server.exe"),
    path.join(dir, "bin", "Release", "whisper-server.exe"),
  ];
  const server = serverCandidates.find((file) => fs.existsSync(file)) || "";
  const pick = (...files) => files.find((file) => fs.existsSync(file)) || "";
  const tiny = path.join(dir, "ggml-tiny.bin");
  const multilingual = path.join(dir, "ggml-base.bin");
  const english = path.join(dir, "ggml-base.en.bin");
  const small = path.join(dir, "ggml-small.bin");
  const chosen = process.env.WHISPER_MODEL && fs.existsSync(process.env.WHISPER_MODEL) ? process.env.WHISPER_MODEL : "";
  // Commands use the base model: it gets whole sentences right far more often than tiny.
  const model = chosen || pick(multilingual, english, tiny);
  // Every phrase spoken in the room is checked for Hey Nova, so that check uses the small, fast model.
  const wakeModel = chosen || pick(tiny, multilingual, english);
  // Urdu and Hindi are heard with the larger "small" model when it is installed: base gets far fewer
  // of their words right. English never waits for it.
  const urduModel = chosen || pick(small, multilingual, tiny);
  return {
    bin,
    server,
    model,
    wakeModel,
    urduModel,
    multilingual: !/\.en\.bin$/i.test(model),
    wakeMultilingual: !/\.en\.bin$/i.test(wakeModel),
  };
}

// Words the speech model is nudged toward. It doubles how often a noisy command comes out exact.
// No city names: the model then writes that city for any other one, and no app name repeated,
// or unclear speech comes out as that app.
const HEAR_PROMPT = "Hey Nova. What's the weather? Open YouTube. Open Notepad. Remind me to call Arham on WhatsApp.";
const WAKE_PROMPT = "Hey Nova.";
// The same commands in Hindi script, for speech heard as Urdu or Hindi.
const URDU_PROMPT = "हे नोवा। वक़्त क्या हुआ है? लाहौर का मौसम कैसा है? यूट्यूब खोलो। अम्मी को व्हाट्सएप पर कॉल करो।";
// Clips are under ten seconds. 512 audio frames cover about ten seconds, and encoding that
// is several times faster than the full thirty-second window.
const AUDIO_CTX = "512";
const HEAR_THREADS = String(Math.max(2, Math.min(4, os.cpus().length)));
const hearServers = {
  command: { port: 8180, model: "", child: null, ready: null },
  wake: { port: 8181, model: "", child: null, ready: null },
  urdu: { port: 8182, model: "", child: null, ready: null },
};
let hearAbort = null;

function hearServerUp(port) {
  return fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(500) }).then((response) => response.status < 500).catch(() => false);
}

/** "wake" and "urdu" have their own server only when their model differs from the command model. */
function hearSlot(kind) {
  const { model, wakeModel, urduModel } = localModelPaths();
  if (kind === "wake" && wakeModel && wakeModel !== model) return "wake";
  if (kind === "urdu" && urduModel && urduModel !== model) return "urdu";
  return "command";
}

function slotModel(paths, slot) {
  return slot === "wake" ? paths.wakeModel : slot === "urdu" ? paths.urduModel : paths.model;
}

function warmServer(slot) {
  const paths = localModelPaths();
  const model = slotModel(paths, slot);
  if (!paths.server || !model) return Promise.resolve(false);
  const entry = hearServers[slot];
  if (entry.ready && entry.model === model) return entry.ready;
  entry.model = model;
  entry.ready = hearServerUp(entry.port).then(async (up) => {
    if (up) return true;
    const child = spawn(paths.server, [
      "-m", model,
      "--host", "127.0.0.1",
      "--port", String(entry.port),
      "-t", HEAR_THREADS,
      "-ac", AUDIO_CTX,
      "--beam-size", "1",
      "--best-of", "1",
      "--no-timestamps",
      "--suppress-nst",
    ], {
      cwd: path.dirname(paths.server),
      shell: false,
      windowsHide: true,
    });
    entry.child = child;
    child.stdout.on("data", () => {});
    child.stderr.on("data", () => {});
    child.on("close", () => {
      if (entry.child !== child) return;
      entry.child = null;
      entry.ready = null;
    });
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (await hearServerUp(entry.port)) return true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    entry.ready = null;
    return false;
  }).catch(() => false);
  return entry.ready;
}

function warmHear() {
  const wake = hearSlot("wake");
  return Promise.all([warmServer("command"), wake === "wake" ? warmServer("wake") : Promise.resolve(true)]).then(([ready]) => ready);
}

function stopHear() {
  for (const entry of Object.values(hearServers)) {
    if (entry.child && !entry.child.killed) entry.child.kill();
    entry.child = null;
    entry.ready = null;
  }
}

function whisperCli(bytes, prompt = HEAR_PROMPT, language = "en", slot = "command") {
  const paths = localModelPaths();
  const { bin } = paths;
  const model = slotModel(paths, slot);
  if (!bin || !model) return windowsHear(bytes);
  const file = path.join(os.tmpdir(), `voice-${Date.now()}.wav`);
  fs.writeFileSync(file, Buffer.from(bytes));
  const hearLanguage = /\.en\.bin$/i.test(model) ? "en" : language;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["-m", model, "-f", file, "-l", hearLanguage, "-t", HEAR_THREADS, "-ac", AUDIO_CTX, "--beam-size", "1", "--best-of", "1", "--no-timestamps", "--prompt", prompt], {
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

/**
 * What the speech model heard: the words, and with language "auto" the language it heard and how sure
 * it is (0 to 1). The command-line fallback reports no language.
 */
async function whisperRequest(bytes, prompt = HEAR_PROMPT, language = "en", kind = "command") {
  const paths = localModelPaths();
  const slot = hearSlot(kind);
  const multilingual = !/\.en\.bin$/i.test(slotModel(paths, slot));
  const hearLanguage = multilingual ? language : "en";
  const fallback = async () => ({ text: await whisperCli(bytes, prompt, hearLanguage === "auto" ? "en" : hearLanguage, slot), language: "", sure: 0 });
  if (!await warmServer(slot)) return fallback();
  const form = new FormData();
  form.set("file", new Blob([Buffer.from(bytes)], { type: "audio/wav" }), "speech.wav");
  form.set("response_format", hearLanguage === "auto" ? "verbose_json" : "json");
  form.set("temperature", "0");
  form.set("language", hearLanguage);
  form.set("prompt", prompt);
  const controller = new AbortController();
  hearAbort = controller;
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`http://127.0.0.1:${hearServers[slot].port}/inference`, { method: "POST", body: form, signal: controller.signal });
    if (!response.ok) return fallback();
    const body = await response.json();
    return {
      text: String(body.text || "").replace(/\[BLANK_AUDIO\]/gi, "").replace(/\s+/g, " ").trim(),
      language: LANGUAGE_CODES[String(body.detected_language || body.language || "").toLowerCase()] || "",
      sure: Number(body.detected_language_probability) || 0,
    };
  } catch {
    if (controller.signal.aborted) return { text: "", language: "", sure: 0 };
    return fallback();
  } finally {
    clearTimeout(timer);
    if (hearAbort === controller) hearAbort = null;
  }
}

const LANGUAGE_CODES = { english: "en", hindi: "hi", urdu: "ur", punjabi: "pa" };

async function whisperHear(bytes, prompt = HEAR_PROMPT, language = "en", kind = "command") {
  return (await whisperRequest(bytes, prompt, language, kind)).text;
}

/** How sure the model must be before speech counts as Urdu or Hindi rather than accented English. */
const URDU_SURE = 0.6;

/** Urdu or Hindi speech, heard in Hindi script and spelled out in Roman Urdu. */
async function hearUrdu(bytes) {
  return romanize(await whisperHear(bytes, URDU_PROMPT, "hi", "urdu"));
}

/**
 * Auto: one pass lets the model tell the language. English is used as heard. Urdu, Hindi or Punjabi
 * counts only when the model is sure, because short accented English often sounds like them to it;
 * that speech is heard again in Hindi script and spelled out in Roman Urdu. Anything else it guessed
 * is heard again as English.
 */
async function hearAuto(bytes) {
  const first = await whisperRequest(bytes, HEAR_PROMPT, "auto");
  if (!first.language || first.language === "en") return first.text;
  if (["hi", "ur", "pa"].includes(first.language) && first.sure >= URDU_SURE) {
    // Heard as Hindi by the same model that will hear it now: the words are already there.
    if (first.language === "hi" && hearSlot("urdu") === "command") return romanize(first.text);
    return hearUrdu(bytes);
  }
  return whisperHear(bytes, HEAR_PROMPT, "en");
}

let hearLanguageCache = { at: 0, value: "auto" };

async function hearLanguage() {
  // Read once every 30 seconds, not on every command: each read is a round trip to the service.
  if (Date.now() - hearLanguageCache.at < 30_000) return hearLanguageCache.value;
  try {
    const settings = await getSettings();
    const language = settings?.language;
    hearLanguageCache = { at: Date.now(), value: language === "en" || language === "ur" || language === "hi" ? language : "auto" };
  } catch {
    hearLanguageCache = { at: Date.now(), value: "auto" };
  }
  return hearLanguageCache.value;
}

async function hearSpeech(bytes) {
  const language = await hearLanguage();
  if (language === "en") return whisperHear(bytes, HEAR_PROMPT, "en");
  // Urdu and Hindi chosen in Settings: no guessing, but English words still come through
  // ("YouTube kholo"), because the Hindi-script words for them are spelled back in English.
  if (language === "ur" || language === "hi") return hearUrdu(bytes);
  return hearAuto(bytes);
}

function hearWake(bytes) {
  return whisperHear(bytes, WAKE_PROMPT, "en", "wake");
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

let speakChild = null;
let speakReady = null;
let speakQueue = Promise.resolve();
const speakWaiters = [];

function speakScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Speech",
    "$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "$voice = @($synth.GetInstalledVoices()) | Where-Object { $_.Enabled -and $_.VoiceInfo.Gender -eq 'Female' -and $_.VoiceInfo.Culture.Name -eq 'en-US' } | Select-Object -First 1",
    "if (-not $voice) { $voice = @($synth.GetInstalledVoices()) | Where-Object { $_.Enabled -and $_.VoiceInfo.Gender -eq 'Female' } | Select-Object -First 1 }",
    "if (-not $voice) { throw 'Windows has no female voice installed.' }",
    "$synth.SelectVoice($voice.VoiceInfo.Name)",
    "[Console]::Out.WriteLine('READY')",
    "[Console]::Out.Flush()",
    "while ($true) {",
    "  $wav = [Console]::In.ReadLine()",
    "  if ($null -eq $wav -or $wav -eq 'QUIT') { break }",
    "  $say = [Console]::In.ReadLine()",
    "  $text = Get-Content -LiteralPath $say -Encoding Unicode -Raw",
    "  $synth.SetOutputToWaveFile($wav)",
    "  $synth.Speak($text)",
    "  $synth.SetOutputToNull()",
    "  [Console]::Out.WriteLine('OK')",
    "  [Console]::Out.Flush()",
    "}",
    "$synth.Dispose()",
  ].join("\n");
}

function warmSpeak() {
  if (speakReady) return speakReady;
  speakReady = new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", speakScript()], {
      shell: false,
      windowsHide: true,
    });
    speakChild = child;
    child.stdin.on("error", () => {});
    let buf = "";
    const timer = setTimeout(() => {
      reject(new Error("Windows voice did not start."));
      if (!child.killed) child.kill();
    }, 15000);
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const line of lines) {
        if (line.trim() === "READY") {
          clearTimeout(timer);
          resolve(true);
        } else if (line.trim() === "OK" || line.trim() === "ERR") {
          const waiter = speakWaiters.shift();
          if (waiter) waiter(line.trim());
        }
      }
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (speakChild !== child) return;
      speakChild = null;
      speakReady = null;
      while (speakWaiters.length) speakWaiters.shift()("ERR");
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("Windows voice did not start."));
    });
    child.stderr.on("data", () => {});
  }).catch((error) => {
    speakReady = null;
    throw error;
  });
  return speakReady;
}

function windowsFemaleWav(text) {
  const run = speakQueue.then(async () => {
    await warmSpeak();
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const say = path.join(os.tmpdir(), `voice-say-${id}.txt`);
    const wav = path.join(os.tmpdir(), `voice-say-${id}.wav`);
    fs.writeFileSync(say, Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(String(text).slice(0, 2000), "utf16le"),
    ]));
    try {
      const status = await new Promise((resolve, reject) => {
        const child = speakChild;
        if (!child) {
          reject(new Error("Windows voice is not running."));
          return;
        }
        const waiter = (line) => {
          clearTimeout(timer);
          resolve(line);
        };
        const timer = setTimeout(() => {
          // Drop this waiter and restart the voice process: a late "OK" from this request
          // must not be paired with the next reply.
          const index = speakWaiters.indexOf(waiter);
          if (index >= 0) speakWaiters.splice(index, 1);
          if (speakChild === child) {
            speakChild = null;
            speakReady = null;
            while (speakWaiters.length) speakWaiters.shift()("ERR");
          }
          if (!child.killed) child.kill();
          reject(new Error("Windows voice timed out."));
        }, 20000);
        speakWaiters.push(waiter);
        child.stdin.write(`${wav}\n${say}\n`);
      });
      if (status !== "OK" || !fs.existsSync(wav)) throw new Error("Windows could not speak.");
      return fs.readFileSync(wav);
    } finally {
      try { fs.rmSync(say, { force: true }); } catch {}
      try { fs.rmSync(wav, { force: true }); } catch {}
    }
  });
  speakQueue = run.then(() => {}, () => {});
  return run;
}

async function speak(text) {
  try {
    const response = await fetch(`${API}/voice/speak`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (response.ok) {
      const audio = Buffer.from(await response.arrayBuffer());
      if (audio.length >= 44) return { engine: "piper", audio: audio.toString("base64") };
    }
  } catch {
    // The female Windows voice speaks when Piper is missing.
  }
  try {
    const audio = await windowsFemaleWav(text);
    if (audio.length >= 44) return { engine: "windows", audio: audio.toString("base64") };
  } catch {
    // The window voice list is the last fallback.
  }
  return { engine: "windows", text };
}

async function voiceStatus() {
  return request("/voice/status");
}

async function me() {
  return request("/users/me");
}

module.exports = { login, chat, conversation, remember, history, reminders, addReminder, setReminderDone, memories, addMemory, updateMemory, deleteMemory, notes, addNote, updateNote, deleteNote, setLanguage, getSettings, setSharing, clearHistory, deleteAccount, transcribe, listen: windowsListen, hear: hearSpeech, hearWake, warmHear, warmSpeak, cancelListen, stopHear, speak, voiceStatus, me, hearEngine, API };
