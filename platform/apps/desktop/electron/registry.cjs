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

function stripWake(text) {
  return String(text || "").replace(/^hey\s+nova\b[,.]?\s*/i, "").trim();
}

function clean(text) {
  return stripWake(text).trim().toLowerCase().replace(/[.?!]+$/g, "");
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

function phoneDigits(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = `92${digits.slice(1)}`;
  if (digits.length < 8 || digits.length > 15) return "";
  return digits;
}

function peopleFrom(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const name = appName(row && row.name);
    const phone = phoneDigits(row && row.phone);
    return name && phone ? { name, phone } : null;
  }).filter(Boolean);
}

function readContacts() {
  const file = process.env.APPDATA ? path.join(process.env.APPDATA, "Voice", "contacts.json") : "";
  const rows = [];
  if (file) {
    try {
      rows.push(...JSON.parse(fs.readFileSync(file, "utf8")));
    } catch {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "[]\n");
      } catch {
        // The call still works when the number is spoken.
      }
    }
  }
  const folder = process.env.USERPROFILE ? path.join(process.env.USERPROFILE, "Contacts") : "";
  if (folder) {
    let names = [];
    try {
      names = fs.readdirSync(folder).filter((name) => name.toLowerCase().endsWith(".contact"));
    } catch {
      names = [];
    }
    for (const name of names) {
      let text = "";
      try {
        text = fs.readFileSync(path.join(folder, name), "utf8");
      } catch {
        continue;
      }
      const given = (text.match(/<(?:[\w-]+:)?GivenName>([^<]*)</) || [])[1] || "";
      const family = (text.match(/<(?:[\w-]+:)?FamilyName>([^<]*)</) || [])[1] || "";
      const number = (text.match(/<(?:[\w-]+:)?Number>([^<]*)</) || [])[1] || "";
      rows.push({ name: `${given} ${family}`.trim(), phone: number });
    }
  }
  return peopleFrom(rows);
}

function resolvePerson(raw, contacts) {
  const spoken = String(raw || "").trim().replace(/^(?:to|for)\s+/, "").replace(/\s+on\s+whatsapp$/, "");
  const named = appName(spoken);
  const direct = phoneDigits(spoken);
  if (direct && spoken.replace(/\D/g, "").length >= 8) return { label: named || "that number", phone: direct };
  if (!named) return { label: "", phone: "" };
  const wanted = named.toLowerCase();
  const list = peopleFrom(contacts);
  let chosen = list.find((row) => row.name.toLowerCase() === wanted);
  if (!chosen && wanted.length >= 3) {
    const prefix = list.filter((row) => row.name.toLowerCase().startsWith(wanted));
    if (prefix.length === 1) chosen = prefix[0];
  }
  if (!chosen) return { label: named, phone: "" };
  return { label: chosen.name, phone: chosen.phone };
}

function allowedLink(url) {
  return url === "https://web.whatsapp.com/"
    || /^https:\/\/web\.whatsapp\.com\/send\?phone=\d{8,15}$/.test(url)
    || /^tel:\+\d{8,15}$/.test(url);
}

function whatsappSearch(label, placeCall) {
  return {
    type: "whatsapp-search",
    who: label,
    call: Boolean(placeCall),
    say: placeCall ? `Calling ${label} on WhatsApp.` : `Opening the WhatsApp chat with ${label}.`,
  };
}

function messageBody(raw) {
  const text = String(raw || "").trim();
  if (!text || text.length > 200 || blocked(text)) return "";
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .,'!?+-]{0,199}$/u.test(text)) return "";
  return text;
}

function messageRequest(text, contacts) {
  const source = String(text || "").trim().replace(/[“”]/g, '"');
  const match = source.match(/^(?:message|text)\s+(.+?)\s+"([^"]+)"\s+on whatsapp[.?!]*$/i);
  if (!match) return null;
  const person = resolvePerson(match[1], contacts);
  const body = messageBody(match[2]);
  if (!person.label || !body) return { type: "refuse", say: "That action is not allowed." };
  return {
    type: "whatsapp-search",
    who: person.label,
    call: false,
    text: body,
    say: `Sent "${body}" to ${person.label} on WhatsApp.`,
  };
}

function looseCall(phrase, contacts, phoneCalls) {
  if (!/\b(call|calls|dial|phone)\b/.test(phrase)) return null;
  const whatsapp = /\bwhatsapp\b/.test(phrase);
  const match = phrase.match(/\+?\d[\d\s().-]{6,}\d/);
  const phone = match ? phoneDigits(match[0]) : "";
  if (phone && (whatsapp || !phoneCalls)) return { type: "whatsapp-number", phone, call: true, say: "Calling that number on WhatsApp." };
  if (phone) return { type: "open-link", url: `tel:+${phone}`, say: "Calling that number." };
  const name = phrase
    .replace(/\b(now|please|can you|could you|would you|do you|will you|kindly|just)\b/g, " ")
    .replace(/\b(call|calls|dial|phone|of|to|for|this|that|the|a|an|number|in|on|whatsapp|me)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const person = resolvePerson(name, contacts);
  if (!person.label) return null;
  if (person.phone && (whatsapp || !phoneCalls)) return { type: "whatsapp-number", phone: person.phone, call: true, say: `Calling ${person.label} on WhatsApp.` };
  if (person.phone) return { type: "open-link", url: `tel:+${person.phone}`, say: `Calling ${person.label}.` };
  return whatsappSearch(person.label, true);
}

function chatByName(who, contacts) {
  const person = resolvePerson(who, contacts);
  if (!person.label) return { type: "refuse", say: "That action is not allowed." };
  if (!person.phone) return whatsappSearch(person.label);
  return { type: "open-link", url: `https://web.whatsapp.com/send?phone=${person.phone}`, say: `Opened the WhatsApp chat with ${person.label}.` };
}

function reachPerson(who, contacts, phoneCalls, whatsapp) {
  const person = resolvePerson(who, contacts);
  if (!person.label) return { type: "refuse", say: "That action is not allowed." };
  if (!person.phone) return whatsappSearch(person.label, true);
  if (whatsapp || !phoneCalls) return { type: "whatsapp-number", phone: person.phone, call: true, say: `Calling ${person.label} on WhatsApp.` };
  return { type: "open-link", url: `tel:+${person.phone}`, say: `Calling ${person.label}.` };
}

function appendExcel(detail) {
  const root = process.env.USERPROFILE ? path.join(process.env.USERPROFILE, "Documents", "Voice") : "";
  if (!root) return null;
  const safe = String(detail || "").replace(/[\r\n"]/g, " ").trim().slice(0, 180);
  if (!safe) return null;
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, "notes.csv");
  if (!fs.existsSync(file)) fs.writeFileSync(file, "time,detail\n");
  fs.appendFileSync(file, `"${new Date().toISOString()}","${safe}"\n`);
  const copies = [
    "C:\\Program Files\\Microsoft Office\\root\\Office16\\EXCEL.EXE",
    "C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\EXCEL.EXE",
  ];
  return { file, excel: copies.find((item) => fs.existsSync(item)) || "" };
}

function plan(text, now = new Date(), options = {}) {
  const phrase = clean(text).replace(/\b(daiel|dail)\b/g, "dial");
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
  const contacts = options.contacts || [];
  const phoneCalls = options.phoneCalls !== false;
  if (/^(?:open|launch|start) whatsapp(?: app| chats?)?$/.test(phrase) || phrase === "open whatsapp chat") {
    return { type: "open-link", url: "https://web.whatsapp.com/", say: "Opened WhatsApp chats." };
  }
  const namedChat = phrase.match(/^(?:open|launch|start) whatsapp chat with (.+)$/) || phrase.match(/^open chat with (.+)$/);
  if (namedChat) return chatByName(namedChat[1], contacts);
  const searched = phrase.match(/^(?:please\s+)?(?:search|find)(?:\s+for)?\s+(.+?)\s+(?:in|on)\s+whatsapp(?:\s+search(?:\s+bar)?)?$/);
  if (searched) {
    const person = resolvePerson(searched[1], contacts);
    if (!person.label) return { type: "refuse", say: "That action is not allowed." };
    return whatsappSearch(person.label);
  }
  const requested = messageRequest(text, contacts);
  if (requested) return requested;
  const message = phrase.match(/^(?:message|text) (.+?) on whatsapp$/);
  if (message) return chatByName(message[1], contacts);
  const waCall = phrase.match(/^(?:whatsapp call|call) (.+?) on whatsapp$/);
  if (waCall) return reachPerson(waCall[1], contacts, phoneCalls, true);
  const call = phrase.match(/^(?:please\s+)?(?:make\s+a\s+)?(?:phone\s+)?call (.+)$/) || phrase.match(/^dial (.+)$/);
  if (call) return reachPerson(call[1], contacts, phoneCalls, false);
  const spoken = looseCall(phrase, contacts, phoneCalls);
  if (spoken) return spoken;
  const excelAdd = phrase.match(/^(?:add|put|save|write)\s+(.+?)\s+(?:in|into|to)\s+excel$/);
  if (excelAdd && excelAdd[1] && excelAdd[1].length <= 180) return { type: "excel-add", detail: excelAdd[1] };
  const open = phrase.match(/^(?:open|launch|start)\s+(.+)$/);
  if (open) {
    const name = open[1].replace(/^website\s+/, "");
    if (APPS[name]) {
      const app = APPS[name];
      return { type: "open-app", label: app.label, file: app.file, args: app.args, sensitive: Boolean(app.sensitive) };
    }
    if (SITES[name]) return { type: "open-url", label: name, url: SITES[name], sensitive: false };
    const domain = /^(?:https:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(?:\/[a-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*)?$/.test(name) ? name : "";
    const url = httpsUrl(name.startsWith("http") ? name : domain ? `https://${domain}` : "");
    if (url) {
      return { type: "open-url", label: url.hostname, url: url.toString(), sensitive: !OPEN_SITES.has(url.hostname) };
    }
    const installed = appName(name);
    if (installed) return { type: "open-named", name: installed, label: installed };
    return { type: "refuse", say: "That app name is not allowed." };
  }
  return { type: "chat", text: text.trim() };
}

let telCache = null;

function telRegistered() {
  if (telCache != null) return telCache;
  const keys = ["HKCU\\Software\\Classes\\tel", "HKLM\\Software\\Classes\\tel"];
  if (keys.some((key) => spawnSync("reg.exe", ["query", key], { shell: false, windowsHide: true, timeout: 4000 }).status === 0)) {
    telCache = true;
    return true;
  }
  const listed = spawnSync("powershell.exe", ["-NoProfile", "-Command", "if (Get-AppxPackage -Name Microsoft.YourPhone) { 'yes' }"], {
    shell: false,
    windowsHide: true,
    timeout: 8000,
    encoding: "utf8",
  });
  telCache = String(listed.stdout || "").includes("yes");
  return telCache;
}

function run(text, deps, now) {
  const phrase = clean(String(text || "")).replace(/\b(daiel|dail)\b/g, "dial");
  const personal = /\b(call|dial|whatsapp|message|text)\b/.test(phrase) || phrase.includes("chat with");
  const wantsPhone = /\b(call|dial)\b/.test(phrase) && !/\bwhatsapp\b/.test(phrase);
  const action = plan(text, now, personal ? {
    contacts: Array.isArray(deps.contacts) ? deps.contacts : readContacts(),
    phoneCalls: typeof deps.phoneCalls === "boolean" ? deps.phoneCalls : wantsPhone && !/on whatsapp$/.test(phrase) ? telRegistered() : false,
  } : {});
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
  if (action.type === "excel-add") {
    const saved = appendExcel(action.detail);
    if (!saved) return Promise.resolve({ say: "That note could not be saved.", source: "command" });
    if (saved.excel) deps.spawn(saved.excel, [saved.file]);
    else deps.spawn("C:\\Windows\\explorer.exe", [saved.file]);
    return Promise.resolve({ say: "Added that to Excel.", source: "command" });
  }
  if (action.type === "open-link") {
    if (!allowedLink(action.url)) return Promise.resolve({ say: "That action is not allowed.", source: "command" });
    deps.spawn("C:\\Windows\\explorer.exe", [action.url]);
    return Promise.resolve({ say: action.say, source: "command" });
  }
  if (action.type === "whatsapp-search" || action.type === "whatsapp-number") {
    const target = action.who || action.phone;
    const say = deps.searchWhatsapp
      ? deps.searchWhatsapp(target, { call: Boolean(action.call), phone: action.phone || "", text: action.text || "" })
      : searchWhatsapp(target, { call: Boolean(action.call), phone: action.phone || "", text: action.text || "" });
    return Promise.resolve({ say: say || action.say, source: "command" });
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

const foundApps = new Map();

function findApp(name) {
  const wanted = appName(name);
  if (!wanted) return null;
  const key = wanted.toLowerCase();
  if (foundApps.has(key)) return foundApps.get(key);
  const found = searchApp(wanted);
  foundApps.set(key, found);
  return found;
}

function searchApp(wanted) {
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

const whatsappSearchScript = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName UIAutomationClient",
  "Add-Type -AssemblyName System.Windows.Forms",
  "if (-not ('VoiceClick' -as [type])) { Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class VoiceClick { [DllImport(\"user32.dll\")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r); [DllImport(\"user32.dll\")] public static extern void mouse_event(int f, int x, int y, int b, int e); public struct RECT { public int Left; public int Top; public int Right; public int Bottom; } }' }",
  "$shell = New-Object -ComObject WScript.Shell",
  "$who = [string]$env:VOICE_WHO",
  "if ($who -notmatch '^[\\p{L}\\p{N}][\\p{L}\\p{N} .''+&()_-]{0,79}$') { exit 4 }",
  "function Chat-Search($root) {",
  "  $edit = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)",
  "  foreach ($item in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $edit)) {",
  "    $n = [string]$item.Current.Name",
  "    if ($n -match 'address|type a message|message to') { continue }",
  "    $w = $item.Current.BoundingRectangle.Width",
  "    if ($w -lt 180 -or $w -gt 900) { continue }",
  "    if ($n -eq '' -or $n -match 'start a new chat') { return $item }",
  "  }",
  "  return $null",
  "}",
  "function Click-Point($target, $proc, $root) {",
  "  $point = New-Object System.Windows.Point",
  "  if (-not $target.TryGetClickablePoint([ref]$point)) { return $false }",
  "  $win = New-Object VoiceClick+RECT",
  "  [void][VoiceClick]::GetWindowRect($proc.MainWindowHandle, [ref]$win)",
  "  $uia = $root.Current.BoundingRectangle",
  "  if ($uia.Width -le 0 -or $uia.Height -le 0) { return $false }",
  "  $x = [int]($win.Left + ($point.X - $uia.X) * (($win.Right - $win.Left) / $uia.Width))",
  "  $y = [int]($win.Top + ($point.Y - $uia.Y) * (($win.Bottom - $win.Top) / $uia.Height))",
  "  if ($x -lt $win.Left -or $x -gt $win.Right -or $y -lt $win.Top -or $y -gt $win.Bottom) { return $false }",
  "  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($x, $y)",
  "  Start-Sleep -Milliseconds 120",
  "  [VoiceClick]::mouse_event(2, 0, 0, 0, 0)",
  "  [VoiceClick]::mouse_event(4, 0, 0, 0, 0)",
  "  return $true",
  "}",
  "function Place-Call($proc) {",
  "  if ($env:VOICE_CALL -ne '1') { return $true }",
  "  $until = (Get-Date).AddSeconds(8)",
  "  while ((Get-Date) -lt $until) {",
  "    $live = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "    $buttonType = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)",
  "    $bestButton = $null",
  "    $top = [double]::MaxValue",
  "    foreach ($item in $live.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonType)) {",
  "      if ([string]$item.Current.Name -ne 'Voice call') { continue }",
  "      $y = $item.Current.BoundingRectangle.Y",
  "      if ($y -lt $top) { $top = $y; $bestButton = $item }",
  "    }",
  "    if ($bestButton -and (Click-Point $bestButton $proc $live)) { return $true }",
  "    Start-Sleep -Milliseconds 400",
  "  }",
  "  return $false",
  "}",
  "function Send-Text($proc, $who) {",
  "  $note = [string]$env:VOICE_TEXT",
  "  if (-not $note) { return $true }",
  "  if ($note.Length -gt 200) { return $false }",
  "  $until = (Get-Date).AddSeconds(6)",
  "  while ((Get-Date) -lt $until) {",
  "    $live = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "    $editType = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)",
  "    $box = $null",
  "    foreach ($item in $live.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editType)) {",
  "      $n = [string]$item.Current.Name",
  "      if ($n -match '(?i)^type a message' -and $n -match ('(?i)' + [regex]::Escape($who))) { $box = $item; break }",
  "    }",
  "    if ($box) {",
  "      if (-not (Click-Point $box $proc $live)) { return $false }",
  "      Start-Sleep -Milliseconds 200",
  "      $focused = [string][System.Windows.Automation.AutomationElement]::FocusedElement.Current.Name",
  "      if ($focused -notmatch '(?i)^type a message') { return $false }",
  "      $keys = $note -replace '([+^%~(){}\\[\\]])', '{$1}'",
  "      $shell.SendKeys($keys)",
  "      $sendUntil = (Get-Date).AddSeconds(3)",
  "      $send = $null",
  "      while ((Get-Date) -lt $sendUntil) {",
  "        Start-Sleep -Milliseconds 250",
  "        $live = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "        $buttonType = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)",
  "        foreach ($item in $live.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonType)) {",
  "          if ([string]$item.Current.Name -eq 'Send') { $send = $item; break }",
  "        }",
  "        if ($send) { break }",
  "      }",
  "      if (-not $send -or -not (Click-Point $send $proc $live)) { return $false }",
  "      return $true",
  "    }",
  "    Start-Sleep -Milliseconds 400",
  "  }",
  "  return $false",
  "}",
  "function WhatsApp-Process {",
  "  return Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match 'WhatsApp' } | Select-Object -First 1",
  "}",
  "if (-not (WhatsApp-Process)) {",
  "  $app = Get-StartApps | Where-Object { $_.Name -match '^WhatsApp' } | Select-Object -First 1",
  "  if ($app -and [string]$app.AppID -match '^[A-Za-z0-9][A-Za-z0-9._!-]+$') {",
  "    Start-Process explorer.exe ('shell:AppsFolder\\' + $app.AppID)",
  "  } else {",
  "    Start-Process explorer.exe 'https://web.whatsapp.com/'",
  "  }",
  "}",
  "$deadline = (Get-Date).AddSeconds(18)",
  "$box = $null",
  "$root = $null",
  "$proc = $null",
  "while ((Get-Date) -lt $deadline) {",
  "  $proc = WhatsApp-Process",
  "  if ($proc) {",
  "    [void]$shell.AppActivate([int]$proc.Id)",
  "    $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "    $box = Chat-Search $root",
  "    if ($box) { break }",
  "  }",
  "  Start-Sleep -Milliseconds 400",
  "}",
  "if (-not $box) { exit 3 }",
  "try { $box.SetFocus() } catch {}",
  "$value = $box.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)",
  "$value.SetValue($who)",
  "$pattern = '(?i)^' + [regex]::Escape($who) + '\\b'",
  "$tail = if ($who -match '^\\d{8,15}$' -and $who.Length -ge 10) { $who.Substring($who.Length - 10) } else { '' }",
  "$picks = @()",
  "$untilRows = (Get-Date).AddSeconds(8)",
  "while ((Get-Date) -lt $untilRows -and $picks.Count -eq 0) {",
  "  Start-Sleep -Milliseconds 400",
  "  $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "  $win = New-Object VoiceClick+RECT",
  "  [void][VoiceClick]::GetWindowRect($proc.MainWindowHandle, [ref]$win)",
  "  $uia = $root.Current.BoundingRectangle",
  "  foreach ($item in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {",
  "    $n = [string]$item.Current.Name",
  "    if ($n.Length -gt 80 -or $item.Current.ControlType.ProgrammaticName -ne 'ControlType.DataItem') { continue }",
  "    $digits = $n -replace '\\D', ''",
  "    if (-not (($tail -and $digits.EndsWith($tail)) -or ($n -match $pattern))) { continue }",
  "    $point = New-Object System.Windows.Point",
  "    if (-not $item.TryGetClickablePoint([ref]$point) -or $uia.Width -le 0) { continue }",
  "    $x = [int]($win.Left + ($point.X - $uia.X) * (($win.Right - $win.Left) / $uia.Width))",
  "    $y = [int]($win.Top + ($point.Y - $uia.Y) * (($win.Bottom - $win.Top) / $uia.Height))",
  "    if ($x -lt $win.Left -or $x -gt $win.Right -or $y -lt $win.Top -or $y -gt $win.Bottom) { continue }",
  "    $picks += [pscustomobject]@{ X = $x; Item = $item }",
  "  }",
  "}",
  "foreach ($pick in ($picks | Sort-Object X | Select-Object -First 3)) {",
  "  $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "  if (-not (Click-Point $pick.Item $proc $root)) { continue }",
  "  Start-Sleep -Milliseconds 700",
  "  if ($env:VOICE_TEXT) {",
  "    if (Send-Text $proc $who) { exit 0 }",
  "    continue",
  "  }",
  "  if (Place-Call $proc) { exit 0 }",
  "}",
  "if ($picks.Count -gt 0) { if ($env:VOICE_TEXT) { exit 7 } else { exit 6 } }",
  "if ($env:VOICE_URL -match '^https://web\\.whatsapp\\.com/send\\?phone=\\d{8,15}$') {",
  "  $editType = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)",
  "  $bar = $null",
  "  foreach ($item in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editType)) {",
  "    if ([string]$item.Current.Name -eq 'Address and search bar') { $bar = $item; break }",
  "  }",
  "  if (-not $bar) { exit 5 }",
  "  try { $bar.SetFocus() } catch { if (-not (Click-Point $bar $proc $root)) { exit 5 } }",
  "  Start-Sleep -Milliseconds 200",
  "  if ([string][System.Windows.Automation.AutomationElement]::FocusedElement.Current.Name -ne 'Address and search bar') { exit 5 }",
  "  $bar.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($env:VOICE_URL)",
  "  Start-Sleep -Milliseconds 150",
  "  if ([string][System.Windows.Automation.AutomationElement]::FocusedElement.Current.Name -ne 'Address and search bar') { exit 5 }",
  "  $shell.SendKeys('{ENTER}')",
  "  Start-Sleep -Milliseconds 1500",
  "  if (Place-Call $proc) { exit 0 }",
  "  exit 6",
  "}",
  "exit 5",
].join("\n");

function searchWhatsapp(name, options = {}) {
  const phone = /^\d{8,15}$/.test(options.phone || "") ? options.phone : "";
  const who = phone || appName(name);
  const text = messageBody(options.text || "");
  if (!who) return "That action is not allowed.";
  const result = spawnSync("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", whatsappSearchScript], {
    shell: false,
    windowsHide: true,
    timeout: 40000,
    encoding: "utf8",
    env: {
      ...process.env,
      VOICE_WHO: who,
      VOICE_CALL: options.call ? "1" : "0",
      VOICE_TEXT: text,
      VOICE_URL: phone ? `https://web.whatsapp.com/send?phone=${phone}` : "",
    },
  });
  if (result.status === 0) {
    if (text) return `Sent "${text}" to ${who} on WhatsApp.`;
    return options.call ? `Calling ${who} on WhatsApp.` : `Opening the WhatsApp chat with ${who}.`;
  }
  if (result.status === 3) return "WhatsApp is open, but the search box was not ready. Sign in, then say the name again.";
  if (result.status === 5) return `I could not find ${who} in WhatsApp.`;
  if (result.status === 6) return "WhatsApp is open, but the call button was not ready.";
  if (result.status === 7) return "WhatsApp is open, but the message box was not ready.";
  return "WhatsApp did not open.";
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

module.exports = { plan, run, APPS, SITES, appName, shortcutAllowed, appIdAllowed, appTarget, findApp, siteFor, openByName, commandNames, phoneDigits, allowedLink, stripWake };
