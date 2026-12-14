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
  return /[|&;<>`$]/.test(text) || /[a-z]:\\/i.test(text) || /\.\.[\\/]/.test(text) || /\b(cmd|powershell|pwsh|bash|reg|regedit|netsh|wmic|diskpart|ftp)\b/i.test(text);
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
    return { type: "refuse", say: "That app or site is not on the allowlist." };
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
  if (action.type === "open-url") {
    deps.spawn("C:\\Windows\\explorer.exe", [action.url]);
    return Promise.resolve({ say: `Opened ${action.label}.`, source: "command" });
  }
  return Promise.resolve({ say: "That action is not allowed.", source: "command" });
}

module.exports = { plan, run, APPS, SITES };
