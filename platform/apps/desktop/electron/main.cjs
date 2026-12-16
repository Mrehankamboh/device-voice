const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, protocol, net, session, screen } = require("electron");
const { pathToFileURL } = require("url");
const { releaseInfo } = require("./release-info.cjs");
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { run, APPS, openByName } = require("./registry.cjs");
const api = require("./api.cjs");

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const icon = nativeImage.createFromDataURL(
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
);

let windowRef = null;
let tray = null;
let wakeChild = null;
let orb = null;
let wakeHold = false;
let wakeProblem = "";
const prefs = { listening: true, startup: false };
const wakeScript = [
  "$ErrorActionPreference = 'Stop'",
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "$OutputEncoding = [Console]::OutputEncoding",
  "Add-Type -AssemblyName System.Speech",
  "$list = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())",
  "$info = $list | Where-Object { $_.Culture.Name -eq 'en-US' } | Select-Object -First 1",
  "if (-not $info) { exit 3 }",
  "$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine $info",
  "try {",
  "  try { $engine.UpdateRecognizerSetting('CFGConfidenceRejectionThreshold', [int]55) } catch {}",
  "  $choices = New-Object System.Speech.Recognition.Choices('hey nova')",
  "  $builder = New-Object System.Speech.Recognition.GrammarBuilder",
  "  $builder.Culture = $info.Culture",
  "  [void]$builder.Append($choices)",
  "  $engine.LoadGrammar((New-Object System.Speech.Recognition.Grammar($builder)))",
  "  $engine.SetInputToDefaultAudioDevice()",
  "  $engine.BabbleTimeout = [TimeSpan]::FromSeconds(2)",
  "  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(400)",
  "  $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(20)",
  "  while ($true) {",
  "    $heard = $engine.Recognize()",
  "    $text = ''",
  "    if ($heard -and $heard.Text) { $text = (($heard.Text.ToLowerInvariant() -replace '[^a-z ]', '') -replace '\\s+', ' ').Trim() }",
  "    if ($heard -and $heard.Confidence -ge 0.7 -and $text -eq 'hey nova') {",
  "      Write-Output 'wake'",
  "      [Console]::Out.Flush()",
  "      break",
  "    }",
  "  }",
  "} finally { if ($engine) { $engine.Dispose() } }",
].join("\n");

function prefsPath() {
  return path.join(app.getPath("userData"), "voice-settings.json");
}

function loadPrefs() {
  try {
    const saved = JSON.parse(fs.readFileSync(prefsPath(), "utf8"));
    if (typeof saved.listening === "boolean") prefs.listening = saved.listening;
    if (typeof saved.startup === "boolean") prefs.startup = saved.startup;
  } catch {
    // The first launch has no saved settings.
  }
}

function savePrefs() {
  fs.mkdirSync(path.dirname(prefsPath()), { recursive: true });
  fs.writeFileSync(prefsPath(), JSON.stringify(prefs));
}

function useBuiltUi() {
  return app.isPackaged || process.env.VOICE_UI === "built";
}

function fromApp(event) {
  const url = event.senderFrame?.url || "";
  if (useBuiltUi()) return url.startsWith("app://voice/");
  return url.startsWith("http://127.0.0.1:5173") || url.startsWith("http://localhost:5173");
}

function serveBuiltUi() {
  const root = path.resolve(__dirname, "..", "dist");
  protocol.handle("app", (request) => {
    const relative = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, "") || "index.html";
    const filePath = path.resolve(root, relative);
    if (filePath !== root && !filePath.startsWith(root + path.sep)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

function launch(file, args) {
  const knownApp = Object.values(APPS).some((item) => item.file === file && JSON.stringify(item.args) === JSON.stringify(args));
  const knownUrl = file === "C:\\Windows\\explorer.exe" && args.length === 1 && (args[0] === "ms-settings:" || args[0].startsWith("https://"));
  if (!knownApp && !knownUrl) throw new Error("That launch is not allowlisted.");
  return spawn(file, args, { shell: false, windowsHide: false });
}

function systemInfo() {
  const gb = Math.round(os.totalmem() / 1024 / 1024 / 1024);
  return `This is ${os.platform()} ${os.release()}, ${os.cpus().length} processors, ${gb} GB memory.`;
}

function wakeStatus() {
  const running = Boolean(wakeChild);
  return {
    available: process.platform === "win32",
    running,
    reason: wakeProblem
      ? wakeProblem
      : running
        ? "Listening only for Hey Nova."
        : "Say Hey Nova, then your command. The mic button still works.",
  };
}

function stopWake() {
  const child = wakeChild;
  wakeChild = null;
  if (!child) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 1500);
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    if (!child.killed) child.kill();
  });
}

function orbPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;background:transparent;overflow:hidden}
    body{height:100vh;display:grid;place-items:center}
    .orb{width:210px;height:210px;border-radius:50%;position:relative;
      background:radial-gradient(circle at 50% 42%, rgba(186,140,255,.28), rgba(18,10,40,.55) 58%, rgba(8,6,20,.2));
      box-shadow:0 28px 50px rgba(120,70,255,.35), inset 0 0 24px rgba(180,230,255,.18);
      border:1px solid rgba(210,190,255,.45);overflow:hidden}
    .orb:before{content:"";position:absolute;inset:8px;border-radius:50%;
      background:linear-gradient(160deg, rgba(255,255,255,.38), transparent 36%);pointer-events:none}
    svg{position:absolute;inset:28px 16px 36px;width:calc(100% - 32px);height:120px}
    .glow{position:absolute;left:50%;bottom:-18px;width:140px;height:28px;transform:translateX(-50%);
      background:radial-gradient(ellipse, rgba(140,90,255,.7), transparent 70%);filter:blur(2px)}
  </style></head><body><div class="orb"><svg viewBox="0 0 200 120" fill="none">
    <path d="M0 70 C 20 20, 40 20, 60 70 S 100 120, 120 70 S 160 20, 200 70" stroke="#7ef0ff" stroke-width="2" opacity=".9"/>
    <path d="M0 62 C 25 28, 45 100, 75 62 S 120 18, 150 74 S 175 108, 200 60" stroke="#c084fc" stroke-width="2" opacity=".85"/>
    <path d="M0 78 C 30 110, 55 30, 90 74 S 130 112, 160 58 S 180 40, 200 76" stroke="#67e8f9" stroke-width="1.5" opacity=".7"/>
  </svg><div class="glow"></div></div>
  <script>
    const paths=[...document.querySelectorAll("path")];
    let tick=0;
    setInterval(()=>{
      tick+=1;
      paths.forEach((path,index)=>{
        const shift=Math.sin((tick+index*12)/10)*16;
        path.setAttribute("transform","translate(0 "+shift.toFixed(1)+")");
      });
    },50);
  </script></body></html>`;
}

function showOrb() {
  if (orb && !orb.isDestroyed()) {
    orb.showInactive();
    return;
  }
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  orb = new BrowserWindow({
    width: 280,
    height: 300,
    x: Math.round(area.x + (area.width - 280) / 2),
    y: Math.round(area.y + area.height * 0.62),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    focusable: false,
    show: false,
    hasShadow: false,
    fullscreenable: false,
    backgroundColor: "#00000000",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const current = orb;
  current.setAlwaysOnTop(true, "screen-saver");
  current.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(orbPage()));
  current.once("ready-to-show", () => {
    if (orb === current && !current.isDestroyed()) current.showInactive();
  });
}

function hideOrb() {
  const current = orb;
  orb = null;
  if (current && !current.isDestroyed()) current.close();
}

function startWake() {
  if (process.platform !== "win32" || !prefs.listening || wakeHold || wakeChild) return;
  const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", wakeScript], {
    shell: false,
    windowsHide: true,
  });
  wakeChild = child;
  let announced = false;
  child.stdout.on("data", (chunk) => {
    if (announced || !prefs.listening) return;
    const heard = `${chunk.toString("utf8")}\n${chunk.toString("utf16le")}`.toLowerCase();
    if (!heard.includes("wake")) return;
    announced = true;
    wakeHold = true;
    wakeProblem = "";
    showOrb();
    windowRef?.webContents.send("assistant:wake");
  });
  child.on("close", (code) => {
    if (wakeChild === child) wakeChild = null;
    if (code === 3) wakeProblem = "English speech recognition is not installed. The mic button still works.";
    if (!prefs.listening || wakeHold) return;
    setTimeout(() => startWake(), code === 0 ? 400 : 5000);
  });
}

function confirm(action) {
  const choice = dialog.showMessageBoxSync(windowRef, {
    type: "question",
    buttons: ["Cancel", "Allow"],
    defaultId: 0,
    cancelId: 0,
    message: "Allow this action?",
    detail: action.label || action.url || "Sensitive action",
  });
  return choice === 1;
}

async function turn(text) {
  const result = await run(String(text || ""), {
    spawn: launch,
    confirm,
    system: systemInfo,
    chat: async (line) => {
      const result = await api.chat(line);
      if (result.clientAction?.type === "open-app") {
        const item = APPS[result.clientAction.name];
        if (item) launch(item.file, item.args);
      }
      if (result.clientAction?.type === "open-url" && String(result.clientAction.url).startsWith("https://")) {
        launch("C:\\Windows\\explorer.exe", [result.clientAction.url]);
      }
      return { say: result.say, source: result.source, confirm: result.confirm || null, saved: true };
    },
    reminders: () => api.reminders(),
    addReminder: (title, dueAt) => api.addReminder(title, dueAt),
    openNamed: (name) => openByName(name, (file, args) => spawn(file, args, { shell: false, windowsHide: false })),
  });
  if (result && result.source === "command" && !result.saved) {
    try {
      await api.remember(text, result.say);
    } catch {
      // The reply is still shown if history is briefly offline.
    }
  }
  return result;
}

function createWindow() {
  windowRef = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 420,
    minHeight: 640,
    frame: false,
    backgroundColor: "#10120f",
    icon,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  windowRef.webContents.setBackgroundThrottling(false);
  windowRef.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (useBuiltUi()) void windowRef.loadURL("app://voice/index.html");
  else void windowRef.loadURL("http://127.0.0.1:5173");
  windowRef.on("close", (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      windowRef.hide();
    }
  });
}

function createTray() {
  tray = new Tray(icon);
  tray.setToolTip("Voice");
  const refresh = () => {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: "Open", click: () => windowRef?.show() },
      {
        label: prefs.listening ? "Stop listening" : "Start listening",
        click: () => {
          prefs.listening = !prefs.listening;
          savePrefs();
          if (!prefs.listening) {
            hideOrb();
            void stopWake();
          }
          else {
            wakeHold = false;
            startWake();
          }
          refresh();
        },
      },
      {
        label: "Quit",
        click: () => {
          app.isQuiting = true;
          hideOrb();
          stopWake();
          app.quit();
        },
      },
    ]));
  };
  refresh();
  tray.on("double-click", () => windowRef?.show());
}

function guard(handler) {
  return (event, payload) => {
    if (!fromApp(event)) throw new Error("This window cannot send that message.");
    return handler(payload);
  };
}

app.whenReady().then(async () => {
  if (process.env.VOICE_SELF_TEST === "1") {
    console.log(JSON.stringify({ version: app.getVersion(), release: releaseInfo(app.getVersion()), wake: wakeStatus(), packaged: app.isPackaged }));
    app.exit(0);
    return;
  }
  loadPrefs();
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    const url = contents.getURL();
    const local = url.startsWith("app://voice/") || url.startsWith("http://127.0.0.1:5173") || url.startsWith("http://localhost:5173");
    callback(local && permission === "media");
  });
  if (useBuiltUi()) serveBuiltUi();
  if (prefs.startup) app.setLoginItemSettings({ openAtLogin: true });
  createWindow();
  createTray();
  void api.warmHear();
  try {
    await api.login();
  } catch {
    // The window shows the backend as offline until it is reachable.
  }
  startWake();
  if (process.env.VOICE_E2E === "1") {
    windowRef.webContents.once("did-finish-load", () => {
      void windowRef.webContents.executeJavaScript(`
        (async () => {
          const status = await window.desktop.status();
          const time = await window.desktop.turn("what time is it");
          const paused = await window.desktop.setListening(false);
          const restored = await window.desktop.setListening(true);
          const reminders = await window.desktop.reminders();
          const history = await window.desktop.history();
          const spoken = await window.desktop.speak("Ready.");
          const stopped = await window.desktop.interrupt();
          return { connected: status.connected, wake: status.wake.reason, updates: status.release.updates, account: status.user && status.user.email, say: time.say, paused: paused.listening, restored: restored.listening, reminders: reminders.rows.map((row) => row.title), historyCount: history.length, voice: spoken.engine, stopped: stopped.state, nodeInPage: typeof require };
        })()
      `).then((result) => {
        console.log("WINDOW_E2E " + JSON.stringify(result));
      }).catch((error) => {
        console.error("WINDOW_E2E_FAIL " + error.message);
        process.exitCode = 1;
      }).finally(() => {
        app.isQuiting = true;
        stopWake();
        app.quit();
      });
    });
  }
});

ipcMain.on("window:minimize", (event) => {
  if (fromApp(event)) windowRef?.minimize();
});
ipcMain.on("window:close", (event) => {
  if (fromApp(event)) windowRef?.hide();
});

ipcMain.handle("assistant:turn", guard((text) => {
  if (typeof text !== "string" || text.trim().length < 1 || text.length > 400) throw new Error("That message is not valid.");
  return turn(text);
}));

ipcMain.handle("assistant:history", guard((query) => {
  if (query != null && typeof query !== "string") throw new Error("That search is not valid.");
  return api.history(typeof query === "string" ? query : "");
}));
ipcMain.handle("assistant:conversation", guard((id) => {
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{8,80}$/.test(id)) throw new Error("That conversation is not valid.");
  return api.conversation(id);
}));
ipcMain.handle("assistant:memories", guard(() => api.memories()));
ipcMain.handle("assistant:memory-add", guard((note) => {
  if (typeof note !== "string" || note.trim().length < 1 || note.length > 500) throw new Error("That memory is not valid.");
  return api.addMemory(note.trim());
}));
ipcMain.handle("assistant:memory-update", guard((payload) => {
  if (!payload || typeof payload.id !== "string" || typeof payload.note !== "string" || payload.note.trim().length < 1 || payload.note.length > 500) throw new Error("That memory is not valid.");
  return api.updateMemory(payload.id, payload.note.trim());
}));
ipcMain.handle("assistant:memory-delete", guard((id) => {
  if (typeof id !== "string" || id.length < 1 || id.length > 80) throw new Error("That memory is not valid.");
  return api.deleteMemory(id);
}));
ipcMain.handle("assistant:notes", guard(() => api.notes()));
ipcMain.handle("assistant:note-add", guard((body) => {
  if (typeof body !== "string" || body.trim().length < 1 || body.length > 1000) throw new Error("That note is not valid.");
  return api.addNote(body.trim());
}));
ipcMain.handle("assistant:note-delete", guard((id) => {
  if (typeof id !== "string" || id.length < 1 || id.length > 80) throw new Error("That note is not valid.");
  return api.deleteNote(id);
}));
ipcMain.handle("assistant:language", guard((language) => {
  if (language !== "en" && language !== "ur" && language !== "hi") throw new Error("That language is not available.");
  return api.setLanguage(language);
}));
ipcMain.handle("assistant:sharing", guard((enabled) => {
  if (typeof enabled !== "boolean") throw new Error("That setting is not valid.");
  return api.setSharing(enabled);
}));
ipcMain.handle("assistant:clear-history", guard(() => api.clearHistory()));
ipcMain.handle("assistant:delete-account", guard((password) => {
  if (typeof password !== "string" || password.length < 4 || password.length > 200) throw new Error("That password is not valid.");
  return api.deleteAccount(password);
}));
ipcMain.handle("assistant:reminders", guard(() => api.reminders()));
ipcMain.handle("assistant:reminder-done", guard((payload) => {
  if (!payload || typeof payload.id !== "string" || typeof payload.done !== "boolean") throw new Error("That reminder is not valid.");
  return api.setReminderDone(payload.id, payload.done);
}));
ipcMain.handle("assistant:status", guard(async () => {
  let voice = { whisper: false, piper: false, mic: "prompt" };
  let user = null;
  let connected = false;
  try {
    voice = await api.voiceStatus();
    user = await api.me();
    connected = true;
  } catch {
    connected = false;
  }
  return { connected, listening: prefs.listening, startup: prefs.startup, wake: wakeStatus(), voice, user, release: releaseInfo(app.getVersion()) };
}));
ipcMain.handle("assistant:listening", guard((enabled) => {
  if (typeof enabled !== "boolean") throw new Error("That setting is not valid.");
  prefs.listening = enabled;
  savePrefs();
  wakeHold = false;
  if (!enabled) {
    hideOrb();
    void stopWake();
  } else startWake();
  return { listening: prefs.listening };
}));
ipcMain.handle("assistant:wake-hold", guard(async () => {
  wakeHold = true;
  await stopWake();
  return { holding: true };
}));
ipcMain.handle("assistant:wake-release", guard(() => {
  wakeHold = false;
  wakeProblem = "";
  hideOrb();
  if (prefs.listening) startWake();
  return wakeStatus();
}));
ipcMain.handle("assistant:startup", guard((enabled) => {
  if (typeof enabled !== "boolean") throw new Error("That setting is not valid.");
  prefs.startup = enabled;
  savePrefs();
  app.setLoginItemSettings({ openAtLogin: enabled });
  return { startup: prefs.startup };
}));
ipcMain.handle("assistant:interrupt", guard(() => {
  api.cancelListen();
  return { state: "interrupted" };
}));
ipcMain.handle("assistant:listen", guard(() => {
  if (!prefs.listening) throw new Error("Listening is off.");
  return api.listen().then((text) => ({ text }));
}));
ipcMain.handle("assistant:hear", guard((bytes) => {
  if (!prefs.listening) throw new Error("Listening is off.");
  const audio = Buffer.from(bytes || []);
  if (audio.length < 44 || audio.length > 8 * 1024 * 1024) throw new Error("That recording is not valid.");
  return api.hear(audio).then((text) => ({ text }));
}));
ipcMain.handle("assistant:transcribe", guard((bytes) => {
  if (!prefs.listening) throw new Error("Listening is off.");
  const audio = Buffer.from(bytes || []);
  if (audio.length < 44 || audio.length > 8 * 1024 * 1024) throw new Error("That recording is not valid.");
  return api.transcribe(audio);
}));
ipcMain.handle("assistant:speak", guard((text) => {
  if (typeof text !== "string" || text.length < 1 || text.length > 2000) throw new Error("That reply cannot be spoken.");
  return api.speak(text);
}));

app.on("window-all-closed", (event) => {
  event.preventDefault();
});
