const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

// Runs a program without a shell and without blocking the Electron main process.
// Resolves with { status, stdout, stderr }; status is null on timeout or spawn failure.
function runProcess(file, args, { timeout = 10000, env } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(file, args, { shell: false, windowsHide: true, ...(env ? { env } : {}) });
    } catch {
      resolve({ status: null, stdout: "", stderr: "" });
      return;
    }
    let stdout = "";
    let stderr = "";
    let done = false;
    const finish = (status) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(null);
    }, timeout);
    if (child.stdout) child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
    if (child.stderr) child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    child.on("error", () => finish(null));
    child.on("close", (code) => finish(code));
  });
}

// Command Prompt, PowerShell and system tools are never opened by voice (README "Voice platform").
const DENIED_NAME_PARTS = [
  "command prompt", "powershell", "pwsh", "terminal", "registry editor", "regedit", "task scheduler",
  "computer management", "group policy", "script host", "wscript", "cscript", "git bash", "wsl",
  "developer command", "services.msc",
];
const DENIED_NAME_WORDS = ["cmd", "mmc", "bash"];
const DENIED_NAME_EXACT = ["run", "services"];
const DENIED_EXES = new Set([
  "cmd.exe", "powershell.exe", "powershell_ise.exe", "pwsh.exe", "wt.exe", "windowsterminal.exe", "regedit.exe",
  "regedt32.exe", "mmc.exe", "wscript.exe", "cscript.exe", "bash.exe", "wsl.exe", "git-bash.exe", "mshta.exe",
]);
const DENIED_EXTS = new Set([".msc", ".bat", ".cmd", ".ps1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".hta", ".reg"]);

function deniedName(raw) {
  const name = String(raw || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!name) return false;
  if (/^uninstall/.test(name)) return true;
  if (DENIED_NAME_EXACT.includes(name)) return true;
  if (DENIED_NAME_PARTS.some((part) => name.includes(part))) return true;
  return DENIED_NAME_WORDS.some((word) => new RegExp(`(?:^|[^a-z0-9])${word}(?:$|[^a-z0-9])`).test(name));
}

function deniedTarget(raw) {
  const target = String(raw || "").trim().replace(/^"|"$/g, "");
  if (!target) return false;
  const base = target.split(/[\\/]/).pop().toLowerCase();
  return DENIED_EXES.has(base) || DENIED_EXTS.has(path.extname(base));
}

function deniedAppId(raw) {
  const id = String(raw || "").toLowerCase();
  if (!id) return false;
  if (/windowsterminal|powershell|canonicalgrouplimited|\bwsl\b/.test(id)) return true;
  return deniedTarget(id);
}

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

/** "what time is it what time is it" -> "what time is it". */
function collapseRepeat(words) {
  const list = words.split(" ");
  for (let size = 1; size <= list.length / 2; size += 1) {
    if (list.length % size) continue;
    const first = list.slice(0, size).join(" ");
    let same = true;
    for (let at = size; at < list.length && same; at += size) same = list.slice(at, at + size).join(" ") === first;
    if (same) return first;
  }
  return words;
}

// Speech comes back with punctuation, fillers and phrases said twice. Questions such as the
// time and date are matched on this tidy form.
function tidySpoken(text) {
  const plain = String(text || "").toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:hey|hay|hi|ok|okay|so|um|uh|please|kindly|nova|can you|could you|would you|will you|tell me|just)\s+)+/, "")
    .replace(/(?:\s+(?:please|nova|now|right now))+$/, "")
    .trim();
  return collapseRepeat(plain);
}

const ASK_TIME = /^(?:(?:what(?:'s| is|s)?\s+)?(?:the\s+)?(?:current\s+)?time(?:\s+is\s+it)?(?:\s+(?:here|in pakistan))?|what time is it|(?:do you know )?what time it is|time kya (?:hai|hua hai|ho gaya hai)|kya time (?:hai|hua hai|ho gaya hai)|kitne baj(?:e|e hain|e hai| gaye| gaye hain)|kitna baja(?: hai)?|(?:kya )?waqt(?: kya)?(?: (?:hua|ho gaya))?(?: hai)?|time kitna (?:hua|ho gaya) hai|samay(?: kya hai| batao)|time batao)$/;
const ASK_DATE = /^(?:(?:what(?:'s| is|s)?\s+)?(?:the\s+|today's\s+|todays\s+)?(?:date|day)(?:\s+is\s+it)?(?:\s+today)?|what (?:day|date) is (?:it|today)(?: today)?|(?:today's|todays) date|(?:aaj )?(?:ki )?(?:date|tareekh|tarikh)(?: kya hai| batao)?|aaj (?:kya|kaun sa|kon sa|konsa) din hai)$/;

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

function normName(raw) {
  return String(raw || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function hasWholeWords(name, wanted) {
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, "u").test(name);
}

// A saved contact is chosen only on an exact name or a whole-word match ("Ali" -> "Ali Khan",
// never "Natalia"). More than one candidate returns `choices` so the caller asks for the full name.
function resolvePerson(raw, contacts) {
  const spoken = String(raw || "").trim().replace(/^(?:to|for)\s+/, "").replace(/\s+on\s+whatsapp$/, "");
  const named = appName(spoken);
  const direct = phoneDigits(spoken);
  if (direct && spoken.replace(/\D/g, "").length >= 8) return { label: named || "that number", phone: direct };
  if (!named) return { label: "", phone: "" };
  const wanted = normName(named);
  const list = peopleFrom(contacts);
  const exact = list.filter((row) => normName(row.name) === wanted);
  const found = exact.length ? exact : list.filter((row) => hasWholeWords(normName(row.name), wanted));
  const unique = found.filter((row, index) => found.findIndex((other) => other.phone === row.phone) === index);
  if (unique.length === 1) return { label: unique[0].name, phone: unique[0].phone };
  if (unique.length > 1) return { label: named, phone: "", choices: unique.map((row) => row.name) };
  return { label: named, phone: "" };
}

function askFullName(person) {
  const names = person.choices.slice(0, 4).join(", ");
  return { type: "say", say: `More than one contact matches "${person.label}": ${names}. Say the full name.` };
}

function sensitiveCall(action, label) {
  return { ...action, sensitive: true, prompt: `Call ${label}?`, allow: "Call", label };
}

function allowedLink(url) {
  return url === "https://web.whatsapp.com/"
    || /^https:\/\/web\.whatsapp\.com\/send\?phone=\d{8,15}$/.test(url)
    || /^tel:\+\d{8,15}$/.test(url);
}

function whatsappSearch(label, placeCall) {
  const action = {
    type: "whatsapp-search",
    who: label,
    call: Boolean(placeCall),
    say: placeCall ? `Calling ${label} on WhatsApp.` : `Opening the WhatsApp chat with ${label}.`,
  };
  return placeCall ? sensitiveCall(action, label) : action;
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
  if (person.choices) return askFullName(person);
  return {
    type: "whatsapp-search",
    who: person.label,
    call: false,
    text: body,
    say: `Sent "${body}" to ${person.label} on WhatsApp.`,
    sensitive: true,
    prompt: `Send "${body}" to ${person.label}?`,
    allow: "Send",
    label: person.label,
  };
}

const CALL_FILLERS = /^(?:(?:now|please|kindly|just|ok|okay|so|hey|abhi|can you|could you|would you|will you|do you)\s+)+/;
const CALL_QUESTION = /^(?:who|whom|whose|what|whats|when|where|why|how|which|did|does|do i|do we|is|are|was|were|have|has|had|should|shall|tell me|show me|list)\b/;
const NOT_A_CALL_TARGET = /^(?:me|us|myself|ourselves|you|yourself|him|her|them|it|back|later|again|someone|somebody|anyone|number|log|logs|history)\b/;
const NOT_NOW = /\b(?:later|yesterday|tomorrow|tonight|today|back|history|logs?)\b/;

function callTarget(raw) {
  const name = String(raw || "").trim()
    .replace(/\s+(?:on|in|via|through|using|pe|par|per)\s+whatsapp$/, "")
    .replace(/\s+(?:right now|now|please|abhi|jaldi)$/, "")
    .replace(/^(?:of|to|for|up)\s+/, "")
    .replace(/^(?:this|that|the)\s+/, "")
    .replace(/\s+number$/, "")
    .trim();
  if (!name || NOT_A_CALL_TARGET.test(name) || NOT_NOW.test(name)) return "";
  return name;
}

// A sentence is a call only when it starts with a call verb ("call X", "phone X", "dial X",
// "ring X", "video call X") or is Roman Urdu "X ko call karo". Questions are never calls.
function callRequest(phrase, contacts, phoneCalls) {
  const text = phrase.replace(CALL_FILLERS, "").trim();
  if (!text || CALL_QUESTION.test(text)) return null;
  const urdu = text.match(/^(.+?)\s+ko\s+(?:whatsapp\s+(?:pe|par|per)\s+)?(?:whatsapp\s+)?(?:video\s+)?(?:call|phone|fon)\s+(?:karo|kar do|kardo|kar dein|kar den|karen|karein|kijiye|kar|lagao|milao)$/);
  const english = urdu ? null : text.match(/^(?:make\s+a\s+)?(?:(?:whatsapp|video|voice|phone)\s+)?(?:call|dial|ring|phone)\s+(.+)$/);
  const rest = urdu ? urdu[1] : english ? english[1] : "";
  if (!rest) return null;
  const whatsapp = /\bwhatsapp\b/.test(phrase);
  const spokenNumber = rest.match(/\+?\d[\d\s().-]{6,}\d/);
  const phone = spokenNumber ? phoneDigits(spokenNumber[0]) : "";
  if (phone) {
    const label = spokenNumber[0].trim();
    if (whatsapp || !phoneCalls) return sensitiveCall({ type: "whatsapp-number", phone, call: true, say: `Calling ${label} on WhatsApp.` }, label);
    return sensitiveCall({ type: "open-link", url: `tel:+${phone}`, say: `Calling ${label}.` }, label);
  }
  const name = callTarget(rest);
  if (!name) return null;
  const person = resolvePerson(name, contacts);
  if (!person.label) return { type: "refuse", say: "That action is not allowed." };
  if (person.choices) return askFullName(person);
  if (!person.phone) return whatsappSearch(person.label, true);
  if (whatsapp || !phoneCalls) return sensitiveCall({ type: "whatsapp-number", phone: person.phone, call: true, say: `Calling ${person.label} on WhatsApp.` }, person.label);
  return sensitiveCall({ type: "open-link", url: `tel:+${person.phone}`, say: `Calling ${person.label}.` }, person.label);
}

function chatByName(who, contacts) {
  const person = resolvePerson(who, contacts);
  if (!person.label) return { type: "refuse", say: "That action is not allowed." };
  if (person.choices) return askFullName(person);
  if (!person.phone) return whatsappSearch(person.label);
  return { type: "open-link", url: `https://web.whatsapp.com/send?phone=${person.phone}`, say: `Opened the WhatsApp chat with ${person.label}.` };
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

const DENIED_SAY = "Command Prompt, PowerShell, and system tools are not opened by voice.";

function plan(text, now = new Date(), options = {}) {
  const phrase = clean(text).replace(/\b(daiel|dail)\b/g, "dial");
  if (!phrase || phrase.length > 400 || blocked(text)) {
    return { type: "refuse", say: "That action is not allowed." };
  }
  const spoken = tidySpoken(stripWake(text));
  if (ASK_TIME.test(spoken)) {
    return { type: "say", say: `It is ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` };
  }
  if (ASK_DATE.test(spoken)) {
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
    if (person.choices) return askFullName(person);
    return whatsappSearch(person.label);
  }
  const requested = messageRequest(text, contacts);
  if (requested) return requested;
  const message = phrase.match(/^(?:message|text) (.+?) on whatsapp$/);
  if (message) return chatByName(message[1], contacts);
  const call = callRequest(phrase, contacts, phoneCalls);
  if (call) return call;
  const excelAdd = phrase.match(/^(?:add|put|save|write)\s+(.+?)\s+(?:in|into|to)\s+excel$/);
  if (excelAdd && excelAdd[1] && excelAdd[1].length <= 180) return { type: "excel-add", detail: excelAdd[1] };
  // Roman Urdu: "YouTube kholo", "notepad open karo", "calculator chalao".
  const urduOpen = phrase.match(/^(.+?)\s+(?:kholo|khol do|kholen|kholein|kholiye|open karo|open kar do|open kardo|chalao|chala do|start karo)$/);
  const open = urduOpen ? [urduOpen[0], urduOpen[1].replace(/\s+(?:ko|app)$/, "")] : phrase.match(/^(?:open|launch|start)\s+(.+)$/);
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
    if (installed && deniedName(installed)) return { type: "refuse", say: DENIED_SAY };
    if (installed) return { type: "open-named", name: installed, label: installed };
    return { type: "refuse", say: "That app name is not allowed." };
  }
  return { type: "chat", text: text.trim() };
}

let telCache = null;
let telPending = null;

function telRegistered() {
  if (telCache != null) return Promise.resolve(telCache);
  if (!telPending) {
    telPending = (async () => {
      const keys = ["HKCU\\Software\\Classes\\tel", "HKLM\\Software\\Classes\\tel"];
      for (const key of keys) {
        if ((await runProcess("reg.exe", ["query", key], { timeout: 4000 })).status === 0) return true;
      }
      const listed = await runProcess("powershell.exe", ["-NoProfile", "-Command", "if (Get-AppxPackage -Name Microsoft.YourPhone) { 'yes' }"], { timeout: 8000 });
      return listed.stdout.includes("yes");
    })().then((found) => {
      telCache = found;
      telPending = null;
      return found;
    });
  }
  return telPending;
}

async function run(text, deps, now) {
  const phrase = clean(String(text || "")).replace(/\b(daiel|dail)\b/g, "dial");
  const personal = /\b(call|dial|ring|phone|whatsapp|message|text|ko)\b/.test(phrase) || phrase.includes("chat with");
  const wantsPhone = /\b(call|dial|ring|phone)\b/.test(phrase) && !/\bwhatsapp\b/.test(phrase);
  const action = plan(text, now, personal ? {
    contacts: Array.isArray(deps.contacts) ? deps.contacts : readContacts(),
    phoneCalls: typeof deps.phoneCalls === "boolean" ? deps.phoneCalls : wantsPhone && !/on whatsapp$/.test(phrase) ? await telRegistered() : false,
  } : {});
  const done = (say) => ({ say, source: "command" });
  if (action.type === "refuse" || action.type === "say") return done(action.say);
  if (action.type === "chat") return deps.chat(action.text);
  if (action.type === "system") return done(deps.system());
  if (action.type === "reminders") return deps.reminders();
  if (action.type === "reminder") return deps.addReminder(action.title, action.dueAt);
  // Sensitive actions (Settings, unknown sites, WhatsApp calls and messages) run only after an explicit yes.
  if (action.sensitive && !(deps.confirm && (await deps.confirm(action)))) return done("Cancelled.");
  if (action.type === "open-app") {
    deps.spawn(action.file, action.args);
    return done(`Opened ${action.label}.`);
  }
  if (action.type === "open-named") {
    const say = deps.openNamed ? await deps.openNamed(action.name) : "That app is not available in this window.";
    return done(say);
  }
  if (action.type === "open-url") {
    deps.spawn("C:\\Windows\\explorer.exe", [action.url]);
    return done(`Opened ${action.label}.`);
  }
  if (action.type === "excel-add") {
    const saved = appendExcel(action.detail);
    if (!saved) return done("That note could not be saved.");
    if (saved.excel) deps.spawn(saved.excel, [saved.file]);
    else deps.spawn("C:\\Windows\\explorer.exe", [saved.file]);
    return done("Added that to Excel.");
  }
  if (action.type === "open-link") {
    if (!allowedLink(action.url)) return done("That action is not allowed.");
    deps.spawn("C:\\Windows\\explorer.exe", [action.url]);
    return done(action.say);
  }
  if (action.type === "whatsapp-search" || action.type === "whatsapp-number") {
    const target = action.who || action.phone;
    const options = { call: Boolean(action.call), phone: action.phone || "", text: action.text || "" };
    const say = deps.searchWhatsapp ? await deps.searchWhatsapp(target, options) : await searchWhatsapp(target, options);
    return done(say || action.say);
  }
  return done("That action is not allowed.");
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

// Checks an explorer.exe argument produced by findApp: a Start Menu shortcut or a
// shell:AppsFolder entry, never a denied tool. main.cjs launch() calls this too.
function namedTargetAllowed(arg, roots = startMenuRoots()) {
  const text = String(arg || "");
  if (/^shell:AppsFolder\\/i.test(text)) {
    const id = text.slice("shell:AppsFolder\\".length);
    return appTarget(id) === text && !deniedAppId(id);
  }
  if (!shortcutAllowed(text, roots)) return false;
  return !deniedName(path.basename(text, path.extname(text)));
}

const foundApps = new Map();

async function findApp(name) {
  const wanted = appName(name);
  if (!wanted) return null;
  if (deniedName(wanted)) return { denied: true };
  const key = wanted.toLowerCase();
  if (foundApps.has(key)) return foundApps.get(key);
  const found = await searchApp(wanted);
  foundApps.set(key, found);
  return found;
}

function checkFoundApp(line, wanted, roots = startMenuRoots()) {
  if (line.startsWith("lnk|")) {
    const [file, target = ""] = line.slice(4).split("|").map((part) => part.trim());
    if (!shortcutAllowed(file, roots)) return null;
    if (deniedName(path.basename(file, path.extname(file))) || deniedTarget(target)) return { denied: true };
    return { file: "C:\\Windows\\explorer.exe", args: [path.resolve(file)], label: wanted };
  }
  if (line.startsWith("app|")) {
    const [id, name = ""] = line.slice(4).split("|").map((part) => part.trim());
    if (deniedAppId(id) || deniedName(name)) return { denied: true };
    const target = appTarget(id);
    if (!target) return null;
    return { file: "C:\\Windows\\explorer.exe", args: [target], label: wanted };
  }
  return null;
}

async function searchApp(wanted) {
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
    "if ($best) {",
    "  $target = ''",
    "  try { $target = [string](New-Object -ComObject WScript.Shell).CreateShortcut($best).TargetPath } catch {}",
    "  Write-Output ('lnk|' + $best + '|' + $target)",
    "  exit 0",
    "}",
    "$appScore = 99",
    "$appId = ''",
    "$appName = ''",
    "Get-StartApps | ForEach-Object {",
    "  $rank = 99",
    "  if ($_.Name.Equals($wanted, [System.StringComparison]::OrdinalIgnoreCase)) { $rank = 0 }",
    "  elseif ($wanted.Length -ge 4 -and $_.Name.StartsWith($wanted, [System.StringComparison]::OrdinalIgnoreCase)) { $rank = 1 }",
    "  elseif ($wanted.Length -ge 4 -and $_.Name.IndexOf($wanted, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $rank = 2 }",
    "  if ($rank -lt $appScore) { $appScore = $rank; $appId = [string]$_.AppID; $appName = [string]$_.Name }",
    "}",
    "if ($appId) { Write-Output ('app|' + $appId + '|' + $appName) }",
  ].join("\n");
  const result = await runProcess("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
    timeout: 20000,
    env: { ...process.env, VOICE_APP: wanted },
  });
  const line = String(result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
  return checkFoundApp(line, wanted);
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
    if (choice && !deniedName(choice)) names.add(choice);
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

function siteKey(name) {
  const key = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  return SITE_ALIASES[key] || key;
}

// Only known sites open directly.
function siteFor(name) {
  return KNOWN_SITES[siteKey(name)] || "";
}

// A guessed https://<name>.com address; it opens only after the user confirms it.
function guessSite(name) {
  const key = siteKey(name);
  if (KNOWN_SITES[key]) return "";
  if (/^[a-z0-9][a-z0-9-]{1,40}$/.test(key)) return `https://${key}.com/`;
  return "";
}

function knownSiteUrl(raw) {
  const url = httpsUrl(String(raw || ""));
  if (!url) return false;
  if (OPEN_SITES.has(url.hostname)) return true;
  return Object.values(KNOWN_SITES).some((site) => new URL(site).hostname === url.hostname);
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
  "function Box-Title($name) {",
  "  return (([string]$name) -replace '(?i)^type a message\\s*(to\\s+)?', '').Trim()",
  "}",
  "function Title-Equals($title, $who) {",
  "  $title = ([string]$title).Trim()",
  "  if ($who -match '^\\d{8,15}$') {",
  "    $digits = $title -replace '\\D', ''",
  "    $tailLen = [Math]::Min(10, $who.Length)",
  "    return ($digits.Length -ge 8 -and $digits.EndsWith($who.Substring($who.Length - $tailLen)))",
  "  }",
  "  return [string]::Equals($title, ([string]$who).Trim(), [System.StringComparison]::OrdinalIgnoreCase)",
  "}",
  "function Chat-Is($proc, $who) {",
  "  $until = (Get-Date).AddSeconds(4)",
  "  while ((Get-Date) -lt $until) {",
  "    $live = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "    $editType = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)",
  "    foreach ($item in $live.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editType)) {",
  "      $n = [string]$item.Current.Name",
  "      if ($n -match '(?i)^type a message') { return (Title-Equals (Box-Title $n) $who) }",
  "    }",
  "    Start-Sleep -Milliseconds 300",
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
  "      if ($n -match '(?i)^type a message' -and (Title-Equals (Box-Title $n) $who)) { $box = $item; break }",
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
  "function Find-Rows {",
  "  $rows = @()",
  "  $live = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "  $win = New-Object VoiceClick+RECT",
  "  [void][VoiceClick]::GetWindowRect($proc.MainWindowHandle, [ref]$win)",
  "  $uia = $live.Current.BoundingRectangle",
  "  foreach ($item in $live.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {",
  "    $n = [string]$item.Current.Name",
  "    if ($n.Length -gt 80 -or $item.Current.ControlType.ProgrammaticName -ne 'ControlType.DataItem') { continue }",
  "    $digits = $n -replace '\\D', ''",
  "    if (-not (($tail -and $digits.EndsWith($tail)) -or ($n -match $pattern))) { continue }",
  "    $point = New-Object System.Windows.Point",
  "    if (-not $item.TryGetClickablePoint([ref]$point) -or $uia.Width -le 0) { continue }",
  "    $x = [int]($win.Left + ($point.X - $uia.X) * (($win.Right - $win.Left) / $uia.Width))",
  "    $y = [int]($win.Top + ($point.Y - $uia.Y) * (($win.Bottom - $win.Top) / $uia.Height))",
  "    if ($x -lt $win.Left -or $x -gt $win.Right -or $y -lt $win.Top -or $y -gt $win.Bottom) { continue }",
  "    if (@($rows | Where-Object { [Math]::Abs($_.Y - $y) -lt 12 }).Count -gt 0) { continue }",
  "    $rows += [pscustomobject]@{ X = $x; Y = $y; Item = $item }",
  "  }",
  "  return $rows",
  "}",
  "$picks = @()",
  "$untilRows = (Get-Date).AddSeconds(8)",
  "while ((Get-Date) -lt $untilRows) {",
  "  Start-Sleep -Milliseconds 400",
  "  $picks = @(Find-Rows)",
  "  if ($picks.Count -gt 0) {",
  "    Start-Sleep -Milliseconds 700",
  "    $again = @(Find-Rows)",
  "    if ($again.Count -gt $picks.Count) { $picks = $again }",
  "    break",
  "  }",
  "}",
  "if ($picks.Count -gt 1) { exit 8 }",
  "if ($picks.Count -eq 1) {",
  "  $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)",
  "  if (-not (Click-Point $picks[0].Item $proc $root)) { if ($env:VOICE_TEXT) { exit 7 } else { exit 6 } }",
  "  Start-Sleep -Milliseconds 700",
  "  if (-not (Chat-Is $proc $who)) { exit 9 }",
  "  if ($env:VOICE_TEXT) {",
  "    if (Send-Text $proc $who) { exit 0 }",
  "    exit 7",
  "  }",
  "  if (Place-Call $proc) { exit 0 }",
  "  exit 6",
  "}",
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

function whatsappResult(status, who, options = {}) {
  const text = messageBody(options.text || "");
  if (status === 0) {
    if (text) return `Sent "${text}" to ${who} on WhatsApp.`;
    return options.call ? `Calling ${who} on WhatsApp.` : `Opening the WhatsApp chat with ${who}.`;
  }
  if (status === 3) return "WhatsApp is open, but the search box was not ready. Sign in, then say the name again.";
  if (status === 5) return `I could not find ${who} in WhatsApp.`;
  if (status === 6) return "WhatsApp is open, but the call button was not ready.";
  if (status === 7) return "WhatsApp is open, but the message box was not ready.";
  if (status === 8) return `More than one chat matches '${who}' — say the full name.`;
  if (status === 9) return `The chat that opened is not named ${who}, so nothing was ${text ? "sent" : options.call ? "called" : "done"}.`;
  return "WhatsApp did not open.";
}

async function searchWhatsapp(name, options = {}) {
  const phone = /^\d{8,15}$/.test(options.phone || "") ? options.phone : "";
  const who = phone || appName(name);
  const text = messageBody(options.text || "");
  if (!who) return "That action is not allowed.";
  const result = await runProcess("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", whatsappSearchScript], {
    timeout: 40000,
    env: {
      ...process.env,
      VOICE_WHO: who,
      VOICE_CALL: options.call ? "1" : "0",
      VOICE_TEXT: text,
      VOICE_URL: phone ? `https://web.whatsapp.com/send?phone=${phone}` : "",
    },
  });
  return whatsappResult(result.status, who, { call: options.call, text });
}

// Opens an installed app, a known site, or (after confirm) a guessed https://<name>.com address.
// `find` is injectable so tests never start PowerShell.
async function openByName(name, spawnImpl, confirm, find = findApp) {
  const key = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
  const target = SITE_ALIASES[key] || name;
  if (deniedName(target)) return DENIED_SAY;
  const open = (file, args) => {
    try {
      spawnImpl(file, args);
      return true;
    } catch {
      return false;
    }
  };
  const found = await find(target);
  if (found && found.denied) return DENIED_SAY;
  if (found) return open(found.file, found.args) ? `Opened ${found.label}.` : `${found.label} could not be opened.`;
  const site = siteFor(target);
  if (site) return open("C:\\Windows\\explorer.exe", [site]) ? `Opened ${target}.` : `${target} could not be opened.`;
  const guessed = guessSite(target);
  if (!guessed) return `I could not find ${target}.`;
  const host = new URL(guessed).hostname;
  const allowed = confirm
    ? await confirm({ type: "open-url", url: guessed, label: host, prompt: `Open ${host}?`, detail: `${target} is not an installed app. This web address was guessed: ${guessed}`, allow: "Open" })
    : false;
  if (!allowed) return "Cancelled.";
  return open("C:\\Windows\\explorer.exe", [guessed]) ? `Opened ${host}.` : `${host} could not be opened.`;
}

module.exports = {
  plan, run, tidySpoken, APPS, SITES, appName, shortcutAllowed, appIdAllowed, appTarget, findApp, siteFor, guessSite, knownSiteUrl, openByName,
  commandNames, phoneDigits, allowedLink, stripWake, resolvePerson, deniedName, deniedTarget, deniedAppId, namedTargetAllowed,
  checkFoundApp, whatsappResult, runProcess,
};
