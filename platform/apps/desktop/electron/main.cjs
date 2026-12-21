const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, protocol, net, session, screen } = require("electron");
const { pathToFileURL } = require("url");
const { releaseInfo } = require("./release-info.cjs");
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { run, APPS, openByName } = require("./registry.cjs");
const api = require("./api.cjs");
const { ensureLocalBackend } = require("./local-server.cjs");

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
let wakeHolds = 0;
let wakeBeat = 0;
let wakeAckTimer = null;
let pendingWake = false;
let wakeProblem = "";
const prefs = { listening: true, startup: false, languageReady: false };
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
  "  try { $engine.UpdateRecognizerSetting('CFGConfidenceRejectionThreshold', [int]20) } catch {}",
  "  $wakeBuilder = New-Object System.Speech.Recognition.GrammarBuilder",
  "  $wakeBuilder.Culture = $info.Culture",
  "  [void]$wakeBuilder.Append((New-Object System.Speech.Recognition.Choices('hey nova')))",
  "  $wakeGrammar = New-Object System.Speech.Recognition.Grammar($wakeBuilder)",
  "  $wakeGrammar.Name = 'wake'",
  "  $engine.LoadGrammar($wakeGrammar)",
  "  try {",
  "    $other = New-Object System.Speech.Recognition.DictationGrammar",
  "    $other.Name = 'other'",
  "    $engine.LoadGrammar($other)",
  "  } catch {}",
  "  $engine.SetInputToDefaultAudioDevice()",
  "  $engine.BabbleTimeout = [TimeSpan]::FromSeconds(2)",
  "  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(450)",
  "  $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(600)",
  "  $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(8)",
  "  while ($true) {",
  "    Write-Output 'NOVA_WAKE_ALIVE'",
  "    [Console]::Out.Flush()",
  "    $heard = $engine.Recognize()",
  "    if (-not $heard) { continue }",
  "    $text = ''",
  "    if ($heard.Text) { $text = (($heard.Text.ToLowerInvariant() -replace '[^a-z ]', '') -replace '\\s+', ' ').Trim() }",
  "    $grammar = ''",
  "    if ($heard.Grammar) { $grammar = $heard.Grammar.Name }",
  "    $phrase = $grammar -eq 'wake' -and $text -eq 'hey nova' -and $heard.Confidence -ge 0.12",
  "    $clear = $text -eq 'hey nova' -and $heard.Confidence -ge 0.5",
  "    if ($phrase -or $clear) {",
  "      Write-Output 'NOVA_WAKE_ONLY'",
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
    if (typeof saved.languageReady === "boolean") prefs.languageReady = saved.languageReady;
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
  const notes = process.env.USERPROFILE ? path.resolve(process.env.USERPROFILE, "Documents", "Voice", "notes.csv") : "";
  const noteFile = notes && args.length === 1 && path.resolve(args[0]) === notes;
  const excel = noteFile && file.toLowerCase().endsWith("\\excel.exe") && (file.toLowerCase().startsWith("c:\\program files\\") || file.toLowerCase().startsWith("c:\\program files (x86)\\"));
  const openNote = noteFile && file.toLowerCase() === "c:\\windows\\explorer.exe";
  if (!knownApp && !knownUrl && !excel && !openNote) throw new Error("That launch is not allowlisted.");
  return spawn(file, args, { shell: false, windowsHide: false });
}

function systemInfo() {
  const gb = Math.round(os.totalmem() / 1024 / 1024 / 1024);
  return `This is ${os.platform()} ${os.release()}, ${os.cpus().length} processors, ${gb} GB memory.`;
}

function wakeStatus() {
  const running = prefs.listening;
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
    const timer = setTimeout(resolve, 400);
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    if (!child.killed) child.kill();
  });
}

function orbPage() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;background:transparent;overflow:hidden;height:100%}
    canvas{display:block;width:100%;height:100%}
  </style></head><body><canvas id="c"></canvas><script>
    const canvas=document.getElementById("c");
    const ctx=canvas.getContext("2d");
    const dpr=Math.min(window.devicePixelRatio||1,2);
    function fit(){canvas.width=Math.round(innerWidth*dpr);canvas.height=Math.round(innerHeight*dpr);ctx.setTransform(dpr,0,0,dpr,0,0)}
    fit();
    function orbit(cx,cy,r,t){
      const paths=[
        {rx:0.55,ry:0.18,tilt:0.1,c:"80,235,255"},
        {rx:0.38,ry:0.42,tilt:-0.22,c:"190,140,255"},
        {rx:0.22,ry:0.5,tilt:0.05,c:"140,210,255"}
      ];
      const spin=t*0.9;
      paths.forEach(function(path){
        ctx.beginPath();
        for(let i=0;i<=80;i++){
          const a=i/80*Math.PI*2;
          const x=cx+Math.cos(a)*r*path.rx;
          const y=cy+Math.sin(a)*r*path.ry+Math.cos(a)*r*path.tilt;
          if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
        }
        ctx.closePath();
        ctx.strokeStyle="rgba("+path.c+",0.55)";
        ctx.lineWidth=Math.max(0.8,r*0.012);
        ctx.stroke();
      });
      const core=ctx.createRadialGradient(cx,cy,0,cx,cy,r*0.16);
      core.addColorStop(0,"rgba(235,250,255,0.95)");
      core.addColorStop(0.45,"rgba(160,220,255,0.45)");
      core.addColorStop(1,"rgba(160,220,255,0)");
      ctx.fillStyle=core;
      ctx.beginPath();ctx.arc(cx,cy,r*0.16,0,Math.PI*2);ctx.fill();
      for(let n=0;n<9;n++){
        const path=paths[n%3];
        const a=spin+n*0.7;
        const x=cx+Math.cos(a)*r*path.rx;
        const y=cy+Math.sin(a)*r*path.ry+Math.cos(a)*r*path.tilt;
        ctx.fillStyle="rgba("+path.c+",0.95)";
        ctx.beginPath();ctx.arc(x,y,Math.max(1.3,r*0.018),0,Math.PI*2);ctx.fill();
      }
    }
    function frame(now){
      const t=now/1000,w=innerWidth,h=innerHeight;
      ctx.clearRect(0,0,w,h);
      ctx.lineJoin="round";ctx.lineCap="round";
      const cx=w*0.5,cy=h*0.40,r=Math.min(w,h)*0.36;
      const floor=ctx.createRadialGradient(cx,cy+r*1.02,r*0.05,cx,cy+r*1.25,r*1.25);
      floor.addColorStop(0,"rgba(155,95,255,0.34)");
      floor.addColorStop(0.42,"rgba(110,60,210,0.07)");
      floor.addColorStop(1,"rgba(110,60,210,0)");
      ctx.fillStyle=floor;ctx.fillRect(0,cy+r*0.5,w,h);
      ctx.save();
      ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.clip();
      const glass=ctx.createRadialGradient(cx-r*0.32,cy-r*0.42,r*0.04,cx,cy+r*0.05,r);
      glass.addColorStop(0,"rgba(255,255,255,0.1)");
      glass.addColorStop(0.48,"rgba(6,4,16,0.02)");
      glass.addColorStop(1,"rgba(130,80,200,0.22)");
      ctx.fillStyle=glass;ctx.fillRect(cx-r,cy-r,r*2,r*2);
      orbit(cx,cy,r,t);
      ctx.restore();
      ctx.beginPath();ctx.arc(cx,cy,r-1,0,Math.PI*2);
      const rim=ctx.createLinearGradient(cx-r,cy-r,cx+r,cy+r);
      rim.addColorStop(0,"rgba(255,255,255,0.98)");
      rim.addColorStop(0.18,"rgba(230,210,255,0.4)");
      rim.addColorStop(0.5,"rgba(160,120,255,0.08)");
      rim.addColorStop(0.78,"rgba(210,180,255,0.45)");
      rim.addColorStop(1,"rgba(255,255,255,0.9)");
      ctx.strokeStyle=rim;ctx.lineWidth=Math.max(1.1,r*0.022);ctx.stroke();
      ctx.beginPath();ctx.arc(cx-r*0.1,cy-r*0.14,r*0.72,Math.PI*1.18,Math.PI*1.5);
      ctx.strokeStyle="rgba(255,255,255,0.82)";ctx.lineWidth=Math.max(1.1,r*0.024);ctx.stroke();
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  </script></body></html>`;
}

function showOrb() {
  if (orb && !orb.isDestroyed()) {
    orb.showInactive();
    return;
  }
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const width = 188;
  const height = 230;
  orb = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + Math.max(24, area.height - height - 28)),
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

function wakeHeld() {
  return wakeHold || wakeHolds > 0;
}

function deliverWake() {
  if (!windowRef || windowRef.isDestroyed() || windowRef.webContents.isLoading()) {
    pendingWake = true;
    return;
  }
  pendingWake = false;
  windowRef.webContents.send("assistant:wake");
  clearTimeout(wakeAckTimer);
  wakeAckTimer = setTimeout(() => {
    if (!wakeHold) return;
    wakeHold = false;
    hideOrb();
    startWake();
  }, 5000);
}

function startWake() {
  return;
  if (process.platform !== "win32" || !prefs.listening || wakeHeld() || wakeChild) return;
  const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", wakeScript], {
    shell: false,
    windowsHide: true,
  });
  wakeChild = child;
  wakeBeat = Date.now();
  let announced = false;
  child.stdout.on("data", (chunk) => {
    wakeBeat = Date.now();
    if (announced || !prefs.listening) return;
    const heard = `${chunk.toString("utf8")}\n${chunk.toString("utf16le")}`.toLowerCase();
    if (!heard.includes("nova_wake_only")) return;
    announced = true;
    wakeHold = true;
    wakeProblem = "";
    showOrb();
    deliverWake();
  });
  child.on("close", (code) => {
    if (wakeChild === child) wakeChild = null;
    if (code === 3) wakeProblem = "English speech recognition is not installed. The mic button still works.";
    if (!prefs.listening || wakeHeld()) return;
    setTimeout(() => startWake(), code === 0 ? 400 : 5000);
  });
}

setInterval(() => {
  if (!prefs.listening || wakeHeld() || !wakeChild) return;
  if (Date.now() - wakeBeat < 20000) return;
  const child = wakeChild;
  wakeChild = null;
  if (child && !child.killed) child.kill();
}, 5000);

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
  try {
    return await runTurn(text);
  } catch (error) {
    if (!String(error && error.message).includes("not reachable")) throw error;
    const up = await ensureLocalBackend();
    if (!up) throw error;
    try {
      await api.login();
    } catch {
      // The next request reports the same failure if sign-in still cannot finish.
    }
    return runTurn(text);
  }
}

async function runTurn(text) {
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
      backgroundThrottling: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  windowRef.webContents.setBackgroundThrottling(false);
  windowRef.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (useBuiltUi()) void windowRef.loadURL("app://voice/index.html");
  else void windowRef.loadURL("http://127.0.0.1:5173");
  windowRef.webContents.on("did-finish-load", () => {
    if (!pendingWake) return;
    deliverWake();
  });
  windowRef.on("close", (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      windowRef.hide();
    }
  });
  windowRef.on("show", () => {
    void (async () => {
      let wasUp = false;
      try {
        const response = await fetch("http://127.0.0.1:3040/health");
        const body = await response.json();
        wasUp = body.ok === true && body.database === "up";
      } catch {
        wasUp = false;
      }
      if (wasUp) return;
      const up = await ensureLocalBackend();
      if (!up || !windowRef || windowRef.isDestroyed()) return;
      try {
        await api.login();
      } catch {
        // The reloaded window reports offline if sign-in still cannot finish.
      }
      windowRef.webContents.reload();
    })();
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
            wakeHolds = 0;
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
  await ensureLocalBackend();
  try {
    await api.login();
    if (!prefs.languageReady) {
      await api.setLanguage("auto");
      prefs.languageReady = true;
      savePrefs();
    }
  } catch {
    // The window shows the backend as offline until it is reachable.
  }
  createWindow();
  createTray();
  void api.warmHear();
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
ipcMain.handle("assistant:settings", guard(() => api.getSettings()));
ipcMain.handle("assistant:language", guard((language) => {
  if (language !== "auto" && language !== "en" && language !== "ur" && language !== "hi") throw new Error("That language is not available.");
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
  } catch (error) {
    connected = false;
    if (String(error && error.message).includes("not reachable") && (await ensureLocalBackend())) {
      try {
        await api.login();
        voice = await api.voiceStatus();
        user = await api.me();
        connected = true;
      } catch {
        connected = false;
      }
    }
  }
  return { connected, listening: prefs.listening, startup: prefs.startup, wake: wakeStatus(), voice, user, release: releaseInfo(app.getVersion()) };
}));
ipcMain.handle("assistant:listening", guard((enabled) => {
  if (typeof enabled !== "boolean") throw new Error("That setting is not valid.");
  prefs.listening = enabled;
  savePrefs();
  wakeHold = false;
  wakeHolds = 0;
  if (!enabled) {
    hideOrb();
    void stopWake();
  } else startWake();
  return { listening: prefs.listening };
}));
ipcMain.handle("assistant:wake-hit", guard(() => {
  showOrb();
  return { shown: true };
}));
ipcMain.handle("assistant:wake-hold", guard(async () => {
  wakeHolds += 1;
  await stopWake();
  return { holding: true };
}));
ipcMain.handle("assistant:wake-ack", guard(() => {
  clearTimeout(wakeAckTimer);
  return { heard: true };
}));
ipcMain.handle("assistant:wake-release", guard(() => {
  wakeHolds = Math.max(0, wakeHolds - 1);
  if (wakeHolds === 0) wakeHold = false;
  wakeProblem = "";
  if (wakeHolds === 0) hideOrb();
  if (prefs.listening && !wakeHeld()) startWake();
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
ipcMain.handle("assistant:hear-wake", guard((bytes) => {
  if (!prefs.listening) throw new Error("Listening is off.");
  const audio = Buffer.from(bytes || []);
  if (audio.length < 44 || audio.length > 8 * 1024 * 1024) throw new Error("That recording is not valid.");
  return api.hearWake(audio).then((text) => ({ text }));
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
