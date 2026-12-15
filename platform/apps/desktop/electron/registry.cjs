const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const APPS = {
  notepad: { label: "Notepad", file: "C:\\Windows\\System32\\notepad.exe", args: [] },
  calculator: { label: "Calculator", file: "C:\\Windows\\System32\\calc.exe", args: [] },
  "file explorer": { label: "File Explorer", file: "C:\\Windows\\explorer.exe", args: [] },
  settings: { label: "Settings", file: "C:\\Windows\\explorer.exe", args: ["ms-settings:"], sensitive: true },
};

const SITES = {
  google: "https://www.google.com/",
  youtube: "https://www.youtube.com/",
  example: "https://example.com/",
  github: "https://github.com/",
};

const OPEN_SITES = new Set(["google.com", "www.google.com", "youtube.com", "www.youtube.com", "example.com", "www.example.com", "github.com", "www.github.com"]);

function blocked(text) {
  return /[|;<>`$]/.test(text) || /[a-z]:\\/i.test(text) || /\.\.[\\/]/.test(text);
}

function clean(text) {
  return text.trim().toLowerCase().replace(/[.?!]+$/g, "");
}

function httpsUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return url;
}

function plan(text, now = new Date()) {
  const phrase = clean(text);
  if (!phrase || phrase.length > 400 || blocked(text)) {
    return { type: "refuse", say: "That action is not allowed." };
  }
  if (/^(what time is it|what's the time|time|waqt|kitna baja)$/.test(phrase)) {
    return { type: "say", say: `It is ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` };
  }
  if (/^(what is the date|what's the date|date|aaj ki date)$/.test(phrase)) {
    return { type: "say", say: `Today is ${now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}.` };
  }
  if (/^(system info|system information)$/.test(phrase)) return { type: "system" };
  if (/^show reminders$/.test(phrase)) return { type: "reminders" };
  const reminder = phrase.match(/^remind me to (.+)$/);
  if (reminder) {
    const due = new Date(now);
    if (reminder[1].includes("tomorrow")) due.setDate(due.getDate() + 1);
    due.setMinutes(due.getMinutes() + (reminder[1].includes("tomorrow") ? 0 : 60));
    if (reminder[1].includes("tomorrow")) due.setHours(9, 0, 0, 0);
    return { type: "reminder", title: reminder[1].replace(/\s+tomorrow$/, ""), dueAt: due.toISOString() };
  }
  const open = phrase.match(/^(?:open|launch|start)\s+(.+)$/);
  if (open) {
    const name = open[1];
    if (APPS[name]) {
      const app = APPS[name];
      return { type: "open-app", label: app.label, file: app.file, args: app.args, sensitive: Boolean(app.sensitive) };
    }
    if (SITES[name]) return { type: "open-url", label: name, url: SITES[name], sensitive: false };
    const url = httpsUrl(name.startsWith("http") ? name : "");
    if (url) {
      return { type: "open-url", label: url.hostname, url: url.toString(), sensitive: !OPEN_SITES.has(url.hostname) };
    }
    const installed = appName(name);
    if (installed) return { type: "open-named", name: installed, label: installed };
    return { type: "refuse", say: "That app name is not allowed." };
  }
  return { type: "chat", text: text.trim() };
}

function run(text, deps, now) {
  const action = plan(text, now);
  if (action.type === "refuse" || action.type === "say") return Promise.resolve({ say: action.say, source: "command" });
  if (action.type === "chat") return deps.chat(action.text);
  if (action.type === "system") return Promise.resolve({ say: deps.system(), source: "command" });
  if (action.type === "reminders") return deps.reminders();
  if (action.type === "reminder") return deps.addReminder(action.title, action.dueAt);
  if (action.sensitive && !deps.confirm(action)) return Promise.resolve({ say: "Cancelled.", source: "command" });
  if (action.type === "open-app") {
    deps.spawn(action.file, action.args);
    return Promise.resolve({ say: `Opened ${action.label}.`, source: "command" });
  }
  if (action.type === "open-named") {
    const say = deps.openNamed ? deps.openNamed(action.name) : "That app is not available in this window.";
    return Promise.resolve(say).then((text) => ({ say: text, source: "command" }));
  }
  if (action.type === "open-url") {
    deps.spawn("C:\\Windows\\explorer.exe", [action.url]);
    return Promise.resolve({ say: `Opened ${action.label}.`, source: "command" });
  }
  return Promise.resolve({ say: "That action is not allowed.", source: "command" });
}

function appName(raw) {
  const name = String(raw || "").trim().replace(/[.?!]+$/g, "");
  if (name.length < 2 || name.length > 80 || blocked(name)) return "";
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .'+&()_-]{0,79}$/u.test(name)) return "";
  return name;
}

function startMenuRoots() {
  return [
    process.env.APPDATA ? path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu") : "",
    process.env.PROGRAMDATA ? path.join(process.env.ProgramData || process.env.PROGRAMDATA, "Microsoft", "Windows", "Start Menu") : "",
  ].filter(Boolean);
}

function shortcutAllowed(file, roots = startMenuRoots()) {
  if (!file) return false;
  const full = path.resolve(String(file));
  if (path.extname(full).toLowerCase() !== ".lnk") return false;
  return roots.some((root) => {
    const base = path.resolve(root);
    return full.toLowerCase().startsWith(base.toLowerCase() + path.sep);
  });
}

function appIdAllowed(id) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}![A-Za-z0-9._-]{1,80}$/.test(String(id || ""));
}

function appTarget(id) {
  const text = String(id || "").trim();
  if (appIdAllowed(text)) return `shell:AppsFolder\\${text}`;
  if (/^\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}\\[A-Za-z0-9_.-]+\.exe$/i.test(text)) return `shell:AppsFolder\\${text}`;
  if (/^Microsoft\.(?:AutoGenerated\.\{[0-9A-F-]{36}\}|Windows\.[A-Za-z0-9.]+)$/i.test(text)) return `shell:AppsFolder\\${text}`;
  try {
    const url = new URL(text);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.toString();
  } catch {
    return "";
  }
  return "";
}

function findApp(name) {
  const wanted = appName(name);
  if (!wanted) return null;
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "$wanted = $env:VOICE_APP",
    "$roots = @(",
    "  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu'),",
    "  (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu')",
    ")",
    "$bestScore = 99",
    "$best = ''",
    "foreach ($root in $roots) {",
    "  if (-not (Test-Path -LiteralPath $root)) { continue }",
    "  Get-ChildItem -LiteralPath $root -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | ForEach-Object {",
    "    $base = $_.BaseName",
    "    $rank = 99",
    "    if ($base.Equals($wanted, [System.StringComparison]::OrdinalIgnoreCase)) { $rank = 0 }",
    "    elseif ($wanted.Length -ge 4 -and $base.StartsWith($wanted, [System.StringComparison]::OrdinalIgnoreCase)) { $rank = 1 }",
    "    elseif ($wanted.Length -ge 4 -and $base.IndexOf($wanted, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $rank = 2 }",
    "    if ($rank -lt $bestScore) { $bestScore = $rank; $best = $_.FullName }",
    "  }",
    "}",
    "if ($best) { Write-Output ('lnk|' + $best); exit 0 }",
    "$appScore = 99",
    "$appId = ''",
    "Get-StartApps | ForEach-Object {",
    "  $rank = 99",
    "  if ($_.Name.Equals($wanted, [System.StringComparison]::OrdinalIgnoreCase)) { $rank = 0 }",
    "  elseif ($wanted.Length -ge 4 -and $_.Name.StartsWith($wanted, [System.StringComparison]::OrdinalIgnoreCase)) { $rank = 1 }",
    "  elseif ($wanted.Length -ge 4 -and $_.Name.IndexOf($wanted, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $rank = 2 }",
    "  if ($rank -lt $appScore) { $appScore = $rank; $appId = [string]$_.AppID }",
    "}",
    "if ($appId) { Write-Output ('app|' + $appId) }",
  ].join("\n");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
    shell: false,
    windowsHide: true,
    encoding: "utf8",
    timeout: 20000,
    env: { ...process.env, VOICE_APP: wanted },
  });
  const line = String(result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
  if (line.startsWith("lnk|")) {
    const file = line.slice(4).trim();
    if (!shortcutAllowed(file)) return null;
    return { file: "C:\\Windows\\explorer.exe", args: [path.resolve(file)], label: wanted };
  }
  if (line.startsWith("app|")) {
    const target = appTarget(line.slice(4).trim());
    if (!target) return null;
    return { file: "C:\\Windows\\explorer.exe", args: [target], label: wanted };
  }
  return null;
}

const KNOWN_SITES = {
  "chat gpt": "https://chatgpt.com/",
  chatgpt: "https://chatgpt.com/",
  facebook: "https://www.facebook.com/",
  instagram: "https://www.instagram.com/",
  messenger: "https://www.messenger.com/",
  twitter: "https://x.com/",
  x: "https://x.com/",
  gmail: "https://mail.google.com/",
  google: "https://www.google.com/",
  youtube: "https://www.youtube.com/",
  github: "https://github.com/",
  whatsapp: "https://web.whatsapp.com/",
};

function speechChoice(name) {
  const text = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!text || text.length > 40 || !/^[a-z0-9][a-z0-9 .'-]*$/.test(text)) return "";
  return text;
}

function addShortcuts(dir, add) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) addShortcuts(full, add);
    else if (entry.name.toLowerCase().endsWith(".lnk")) add(path.basename(entry.name, path.extname(entry.name)));
  }
}

function commandNames() {
  const names = new Set();
  const add = (name) => {
    const choice = speechChoice(name);
    if (choice) names.add(choice);
  };
  Object.keys(APPS).forEach(add);
  Object.keys(KNOWN_SITES).forEach(add);
  startMenuRoots().forEach((root) => addShortcuts(root, add));
  return [...names];
}

const SITE_ALIASES = {
  face: "facebook",
  fb: "facebook",
  "face book": "facebook",
};

function siteFor(name) {
  let key = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (SITE_ALIASES[key]) key = SITE_ALIASES[key];
  if (KNOWN_SITES[key]) return KNOWN_SITES[key];
  if (/^[a-z0-9][a-z0-9-]{1,40}$/.test(key)) return `https://${key}.com/`;
  return "";
}

function openByName(name, spawnImpl) {
  const key = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  const target = SITE_ALIASES[key] || name;
  const found = findApp(target);
  if (found) {
    spawnImpl(found.file, found.args);
    return `Opened ${found.label}.`;
  }
  const site = siteFor(target);
  if (!site) return `I could not find ${target}.`;
  spawnImpl("C:\\Windows\\explorer.exe", [site]);
  return `Opened ${target}.`;
}

module.exports = { plan, run, APPS, SITES, appName, shortcutAllowed, appIdAllowed, appTarget, findApp, siteFor, openByName, commandNames };
