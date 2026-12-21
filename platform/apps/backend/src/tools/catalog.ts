export type Language = "en" | "ur" | "hi";
export type LanguageSetting = Language | "auto";

export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
}

export interface ArgRule {
  type: "string" | "boolean";
  min?: number;
  max?: number;
  values?: string[];
}

export interface ToolSpec {
  sensitive: boolean;
  timeoutMs: number;
  args: Record<string, ArgRule>;
}

const APPS = new Set(["notepad", "calculator", "file explorer", "settings"]);
const OPEN_HOSTS = new Set(["google.com", "www.google.com", "youtube.com", "www.youtube.com", "example.com", "www.example.com", "github.com", "www.github.com"]);

export const TOOLS: Record<string, ToolSpec> = {
  time: { sensitive: false, timeoutMs: 1000, args: {} },
  date: { sensitive: false, timeoutMs: 1000, args: {} },
  list_reminders: { sensitive: false, timeoutMs: 2000, args: {} },
  due_reminders: { sensitive: false, timeoutMs: 2000, args: {} },
  create_reminder: { sensitive: false, timeoutMs: 2000, args: { title: { type: "string", min: 1, max: 200 }, dueAt: { type: "string", min: 16, max: 40 } } },
  update_reminder: { sensitive: false, timeoutMs: 2000, args: { title: { type: "string", min: 1, max: 200 }, next: { type: "string", min: 1, max: 200 } } },
  delete_reminder: { sensitive: true, timeoutMs: 2000, args: { title: { type: "string", min: 1, max: 200 } } },
  list_notes: { sensitive: false, timeoutMs: 2000, args: {} },
  create_note: { sensitive: false, timeoutMs: 2000, args: { body: { type: "string", min: 1, max: 1000 } } },
  update_note: { sensitive: false, timeoutMs: 2000, args: { title: { type: "string", min: 1, max: 200 }, body: { type: "string", min: 1, max: 1000 } } },
  delete_note: { sensitive: true, timeoutMs: 2000, args: { title: { type: "string", min: 1, max: 200 } } },
  search_history: { sensitive: false, timeoutMs: 2000, args: { query: { type: "string", min: 1, max: 80 } } },
  propose_memory: { sensitive: false, timeoutMs: 1000, args: { note: { type: "string", min: 1, max: 500 } } },
  save_memory: { sensitive: true, timeoutMs: 2000, args: { note: { type: "string", min: 1, max: 500 } } },
  list_memory: { sensitive: false, timeoutMs: 2000, args: {} },
  update_memory: { sensitive: false, timeoutMs: 2000, args: { note: { type: "string", min: 1, max: 200 }, next: { type: "string", min: 1, max: 500 } } },
  delete_memory: { sensitive: true, timeoutMs: 2000, args: { note: { type: "string", min: 1, max: 200 } } },
  set_language: { sensitive: false, timeoutMs: 2000, args: { language: { type: "string", values: ["auto", "en", "ur", "hi"] } } },
  open_app: { sensitive: false, timeoutMs: 1000, args: { name: { type: "string", values: ["notepad", "calculator", "file explorer", "settings"] } } },
  open_url: { sensitive: false, timeoutMs: 1000, args: { url: { type: "string", min: 12, max: 300 } } },
  search_web: { sensitive: false, timeoutMs: 4000, args: { query: { type: "string", min: 1, max: 200 } } },
  weather: { sensitive: false, timeoutMs: 8000, args: { place: { type: "string", max: 40 } } },
};

export function languageOf(value: string | undefined): Language {
  if (value === "ur" || value === "hi") return value;
  return "en";
}

export function languageFromText(text: string): Language {
  if (/[\u0600-\u06FF]/.test(text)) return "ur";
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  return "en";
}

export function containsSecret(text: string): boolean {
  return /password|passcode|api key|private key|cvv|one-time code|\bpin\b/i.test(text)
    || /AIza[0-9A-Za-z_-]{10,}/.test(text)
    || /AQ\.[0-9A-Za-z_-]{10,}/.test(text)
    || /\b(?:\d[ -]?){13,19}\b/.test(text);
}

export function validateArgs(tool: string, raw: Record<string, unknown>): Record<string, string> {
  const spec = TOOLS[tool];
  if (!spec) throw new Error("That tool is not available.");
  const keys = Object.keys(raw);
  const allowed = Object.keys(spec.args);
  if (keys.some((key) => !allowed.includes(key))) throw new Error("That action has an unexpected argument.");
  const args: Record<string, string> = {};
  for (const [key, rule] of Object.entries(spec.args)) {
    const value = raw[key];
    if (typeof value !== "string") throw new Error("That action is missing a detail.");
    const text = value.trim();
    if (rule.values && !rule.values.includes(text)) throw new Error("That choice is not allowed.");
    if ((rule.min && text.length < rule.min) || (rule.max && text.length > rule.max)) throw new Error("That detail is not valid.");
    if (/[|&;<>`$]/.test(text) || /[a-z]:\\/i.test(text) || /\b(cmd|powershell|pwsh|bash)\b/i.test(text)) throw new Error("That action is not allowed.");
    args[key] = text;
  }
  if (tool === "open_url") {
    const url = new URL(args.url);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Only a normal https address can be opened.");
    args.url = url.toString();
  }
  if (tool === "create_reminder" && Number.isNaN(Date.parse(args.dueAt))) throw new Error("That reminder time is not valid.");
  return args;
}

export function urlNeedsConfirm(url: string): boolean {
  return !OPEN_HOSTS.has(new URL(url).hostname);
}

export function appNeedsConfirm(name: string): boolean {
  return name === "settings";
}

export function knownApp(name: string): boolean {
  return APPS.has(name);
}

function clean(text: string): string {
  return text.trim().toLowerCase().replace(/[.?!]+$/g, "");
}

function dueFrom(title: string, now: Date): { title: string; dueAt: string } {
  const tomorrow = /\stomorrow$/i.test(title);
  const due = new Date(now);
  const name = title.replace(/\s+tomorrow$/i, "");
  if (tomorrow) {
    due.setDate(due.getDate() + 1);
    due.setHours(9, 0, 0, 0);
  } else {
    due.setMinutes(due.getMinutes() + 60);
  }
  return { title: name, dueAt: due.toISOString() };
}

export function detectIntent(text: string, now = new Date()): ToolCall | "confirm" | "cancel" | null {
  const phrase = text.trim().replace(/[.?!]+$/g, "");
  const lower = clean(text);
  if (!lower || lower.length > 400) return null;
  if (/^(yes|yes save|yes save it|confirm|haan|haan save)$/.test(lower)) return "confirm";
  if (/^(no|cancel|nahi|mat save)$/.test(lower)) return "cancel";
  if (/^(what time is it|what's the time|time|waqt|kitna baja|time kya hai|samay kya hai|samay batao)$/.test(lower)) return { tool: "time", args: {} };
  if (/^(what is the date|what's the date|date|aaj ki date|tareekh|aaj ki tarikh)$/.test(lower)) return { tool: "date", args: {} };
  if (/^(show reminders|my reminders|meri reminders|due reminders)$/.test(lower)) {
    return { tool: lower.startsWith("due") ? "due_reminders" : "list_reminders", args: {} };
  }
  const reminder = phrase.match(/^(?:remind me to|yaad dilana|reminder)\s+(.+)$/i);
  if (reminder) return { tool: "create_reminder", args: dueFrom(reminder[1], now) };
  const renameReminder = phrase.match(/^update reminder (.+) to (.+)$/i);
  if (renameReminder) return { tool: "update_reminder", args: { title: renameReminder[1], next: renameReminder[2] } };
  const dropReminder = phrase.match(/^delete reminder (.+)$/i);
  if (dropReminder) return { tool: "delete_reminder", args: { title: dropReminder[1] } };
  if (/^(show notes|my notes)$/.test(lower)) return { tool: "list_notes", args: {} };
  const note = phrase.match(/^(?:make a note|note|yaad likho):?\s+(.+)$/i);
  if (note) return { tool: "create_note", args: { body: note[1] } };
  const editNote = phrase.match(/^update note (.+) to (.+)$/i);
  if (editNote) return { tool: "update_note", args: { title: editNote[1], body: editNote[2] } };
  const dropNote = phrase.match(/^delete note (.+)$/i);
  if (dropNote) return { tool: "delete_note", args: { title: dropNote[1] } };
  const history = phrase.match(/^(?:search chats for|search history for|search conversations for)\s+(.+)$/i);
  if (history) return { tool: "search_history", args: { query: history[1] } };
  const memory = phrase.match(/^(?:remember that|yaad rakhna)\s+(.+)$/i);
  if (memory) return { tool: "propose_memory", args: { note: memory[1] } };
  if (/^(show memories|my memories)$/.test(lower)) return { tool: "list_memory", args: {} };
  const editMemory = phrase.match(/^update memory (.+) to (.+)$/i);
  if (editMemory) return { tool: "update_memory", args: { note: editMemory[1], next: editMemory[2] } };
  const forget = phrase.match(/^(?:forget|delete memory)\s+(.+)$/i);
  if (forget) return { tool: "delete_memory", args: { note: forget[1] } };
  const language = lower.match(/^set language to (auto|english|urdu|hindi|en|ur|hi)$/);
  if (language) {
    const map: Record<string, LanguageSetting> = { auto: "auto", english: "en", urdu: "ur", hindi: "hi", en: "en", ur: "ur", hi: "hi" };
    return { tool: "set_language", args: { language: map[language[1]] } };
  }
  const web = phrase.match(/^(?:search the web for|search for)\s+(.+)$/i);
  if (web) return { tool: "search_web", args: { query: web[1] } };
  const weather = weatherQuery(phrase);
  if (weather !== null) return { tool: "weather", args: { place: weather } };
  const open = phrase.match(/^(?:open|launch|start)\s+(.+)$/i);
  if (open) {
    const name = open[1].toLowerCase();
    if (APPS.has(name)) return { tool: "open_app", args: { name } };
    if (open[1].toLowerCase().startsWith("https://")) return { tool: "open_url", args: { url: open[1] } };
    return { tool: "rejected", args: { name } };
  }
  return null;
}

const PHRASES: Record<Language, Record<string, string>> = {
  en: {
    time: "It is {value}.",
    date: "Today is {value}.",
    none: "Nothing matched.",
    secret: "I will not save passwords or sign-in secrets.",
    ask: "Save this memory? {value}",
    confirm: "Allow this action? {value}",
    cancelled: "Cancelled.",
    nothing: "There is nothing waiting for confirmation.",
    invalid: "That action is not valid.",
    unavailable: "That action is not available.",
    timeout: "That action timed out.",
    saved: "Saved.",
    deleted: "Deleted.",
    updated: "Updated.",
    language: "Language is now {value}.",
    searchLimit: "The free lookup did not answer. This app will not use a paid search service.",
    cool: "The free search is cooling down. Try again in a moment.",
    weather: "The weather is {value}.",
    weatherMiss: "I could not read the weather.",
  },
  ur: {
    time: "Waqt {value} hai.",
    date: "Aaj {value} hai.",
    none: "Kuch nahi mila.",
    secret: "Password ya sign-in secret save nahi hoga.",
    ask: "Kya yeh memory save karun? {value}",
    confirm: "Kya yeh action allow karun? {value}",
    cancelled: "Cancel ho gaya.",
    nothing: "Confirm karne ke liye koi action nahi hai.",
    invalid: "Yeh action valid nahi hai.",
    unavailable: "Yeh action available nahi hai.",
    timeout: "Yeh action time out ho gaya.",
    saved: "Save ho gaya.",
    deleted: "Delete ho gaya.",
    updated: "Update ho gaya.",
    language: "Zuban ab {value} hai.",
    searchLimit: "Free lookup ka jawab nahi mila. Paid search use nahi hogi.",
    cool: "Free search thodi der ke liye ruki hai.",
    weather: "Mausam {value} hai.",
    weatherMiss: "Mausam nahi mila.",
  },
  hi: {
    time: "समय {value} है।",
    date: "आज {value} है।",
    none: "कुछ नहीं मिला।",
    secret: "पासवर्ड या साइन-इन सीक्रेट सेव नहीं होगा।",
    ask: "क्या यह मेमोरी सेव करूँ? {value}",
    confirm: "क्या यह क्रिया होने दूँ? {value}",
    cancelled: "रद्द हो गया।",
    nothing: "पुष्टि के लिए कोई क्रिया नहीं है।",
    invalid: "यह क्रिया मान्य नहीं है।",
    unavailable: "यह क्रिया उपलब्ध नहीं है।",
    timeout: "यह क्रिया समय से बाहर हो गई।",
    saved: "सेव हो गया।",
    deleted: "हटा दिया गया।",
    updated: "अपडेट हो गया।",
    language: "भाषा अब {value} है।",
    searchLimit: "मुफ्त खोज का जवाब नहीं मिला। पेड सर्च इस्तेमाल नहीं होगी।",
    cool: "मुफ्त खोज थोड़ी देर के लिए रुकी है।",
    weather: "मौसम {value} है।",
    weatherMiss: "मौसम नहीं मिला।",
  },
};

export function weatherQuery(text: string): string | null {
  const phrase = text.trim().replace(/[.?!]+$/g, "");
  if (/^(?:open|launch|start|search the web for|search for)\s+/i.test(phrase)) return null;
  if (!/\b(?:weather|mausam)\b/i.test(phrase) && !/موسم/.test(phrase)) return null;
  const tail = /\b(?:weather|mausam)\b\s*(.*)$/i.exec(phrase);
  let place = (tail?.[1] || "").replace(/^(?:(?:in|of|at|for|ka|ki|kya|hai|batao|bata|please|today|aaj)\s+)+/i, "").trim();
  if (!place) {
    place = phrase
      .replace(/\b(?:weather|mausam|what|whats|what's|is|the|a|tell|me|about|please|aaj|ka|ki|in|of|at|for|today)\b/gi, " ")
      .replace(/موسم/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return place.replace(/[^a-zA-Z \-]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
}

export function phrase(language: Language, key: string, value = ""): string {
  return (PHRASES[language][key] || PHRASES.en[key] || key).replace("{value}", value);
}

export function toolFromModel(text: string): ToolCall | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(trimmed) as { tool?: unknown; args?: unknown };
    if (!parsed || typeof parsed.tool !== "string" || typeof parsed.args !== "object" || !parsed.args) return null;
    return { tool: parsed.tool, args: parsed.args as Record<string, unknown> };
  } catch {
    return null;
  }
}
