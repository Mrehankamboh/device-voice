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

/** Model-proposed edits that change saved data. They wait for a yes, like save_memory. */
export const MODEL_CONFIRM_TOOLS = new Set(["update_memory", "update_note", "update_reminder"]);

// Real secret shapes only. A bare word such as "pin this note" or "change my password" is not a secret.
const SECRET_PATTERNS: RegExp[] = [
  /\b(?:password|passcode|passwd|pwd)\b\s*(?:is|was|=|:)\s*\S+/i,
  /\b(?:password|passcode|passwd)\b\s+(?=\S*[\d!@#$%^&*])\S{4,}/i,
  /\b(?:atm\s+|card\s+)?pin(?:\s*(?:code|number))?\b\s*(?:is|was|=|:)?\s*\d{3,8}\b/i,
  /\bcvv2?\b\s*(?:is|=|:)?\s*\d{3,4}\b/i,
  /\b(?:one[- ]time code|otp|verification code|security code)\b\s*(?:is|=|:)?\s*\d{4,8}\b/i,
  /\b(?:api[ _-]?key|secret[ _-]?key|private[ _-]?key|access[ _-]?token|auth[ _-]?token)\b\s*(?:is|=|:)?\s*\S+/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /AIza[0-9A-Za-z_-]{10,}/,
  /AQ\.[0-9A-Za-z_-]{10,}/,
  /\b(?:sk|rk)[-_](?:live[-_]|test[-_]|proj[-_])?[0-9A-Za-z]{16,}\b/,
  /\bgh[pousr]_[0-9A-Za-z]{20,}\b/,
  /\bxox[abpr]-[0-9A-Za-z-]{10,}\b/,
  /\b(?:\d[ -]?){13,19}\b/,
];

export function containsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

const SHELL_CHARS = /[|&;<>`$]/;
const SHELL_WORDS = /\b(cmd|powershell|pwsh|bash)\b/i;
const DRIVE_PATH = /[a-z]:\\/i;

/** Only arguments that name a program or address are checked for shell syntax. Note text, titles and search words are data. */
function shellSafe(tool: string, key: string, text: string): boolean {
  if (tool === "open_app" && key === "name") return !SHELL_CHARS.test(text) && !SHELL_WORDS.test(text) && !DRIVE_PATH.test(text);
  if (tool === "open_url" && key === "url") {
    // The query string may hold "&" and words like "bash"; only the address part before it is checked.
    const head = text.split(/[?#]/)[0];
    return !SHELL_CHARS.test(head) && !DRIVE_PATH.test(head) && !/\s/.test(head);
  }
  return true;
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
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text) || !shellSafe(tool, key, text)) throw new Error("That action is not allowed.");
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

const REDIRECT_PATH = /^\/(?:url|redirect|redir|out|outgoing|away|exit|link|leave|goto|r)(?:\/|$)/i;

/** True when an allowlisted address is really a jump to another site, such as https://www.google.com/url?q=https://evil.example */
export function looksLikeRedirect(url: URL): boolean {
  if (REDIRECT_PATH.test(url.pathname)) return true;
  for (const value of url.searchParams.values()) {
    // searchParams has already decoded once; a second layer of encoding is caught by the %3a form.
    if (/^\s*(?:https?:|\/\/|https?%3a|javascript:|data:|file:)/i.test(value)) return true;
  }
  return false;
}

export function urlNeedsConfirm(url: string): boolean {
  const parsed = new URL(url);
  return !OPEN_HOSTS.has(parsed.hostname) || looksLikeRedirect(parsed);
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

/** "what time is it what time is it" -> "what time is it". */
function collapseRepeat(words: string): string {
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

/**
 * Speech comes back with punctuation, fillers and phrases said twice ("Hey Nova, tell me what time
 * it is. What time is it?"). Spoken questions are matched on this tidy form.
 */
export function tidySpoken(text: string): string {
  const plain = text.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:hey|hay|hi|ok|okay|so|um|uh|please|kindly|nova|can you|could you|would you|will you|tell me|just)\s+)+/, "")
    .replace(/(?:\s+(?:please|nova|now|right now))+$/, "")
    .trim();
  return collapseRepeat(plain);
}

const ASK_TIME = /^(?:(?:what(?:'s| is|s)?\s+)?(?:the\s+)?(?:current\s+)?time(?:\s+is\s+it)?(?:\s+(?:here|in pakistan))?|what time is it|(?:do you know )?what time it is|time kya (?:hai|hua hai|ho gaya hai)|kya time (?:hai|hua hai|ho gaya hai)|kitne baj(?:e|e hain|e hai| gaye| gaye hain)|kitna baja(?: hai)?|(?:kya )?waqt(?: kya)?(?: (?:hua|ho gaya))?(?: hai)?|time kitna (?:hua|ho gaya) hai|samay(?: kya hai| batao)|time batao)$/;
const ASK_DATE = /^(?:(?:what(?:'s| is|s)?\s+)?(?:the\s+|today's\s+|todays\s+)?(?:date|day)(?:\s+is\s+it)?(?:\s+today)?|what (?:day|date) is (?:it|today)(?: today)?|(?:today's|todays) date|(?:aaj )?(?:ki )?(?:date|tareekh|tarikh)(?: kya hai| batao)?|aaj (?:kya|kaun sa|kon sa|konsa) din hai)$/;

const RELATIVE = /(?:^|\s)in\s+(\d{1,4}|an?|one|half an)\s+(minutes?|mins?|hours?|hrs?)\b/i;
const DAY = /(?:^|\s)(tomorrow|today|tonight)\b/i;
const AT_TIME = /(?:^|\s)at\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?(?![\w:])/i;
const BARE_TIME = /(?:^|\s)(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?!\w)/i;

/**
 * Reads the time out of a spoken reminder, in this computer's local time:
 * "at 5pm", "at 5:30", "at 17:00", "in 20 minutes", "tomorrow at 9", "tomorrow".
 * A time that has already passed today moves to tomorrow. With no time, the reminder is due in an hour.
 */
export function dueFrom(title: string, now: Date): { title: string; dueAt: string } {
  let name = ` ${title.trim()} `;
  let due: Date | null = null;
  const relative = RELATIVE.exec(name);
  if (relative) {
    const raw = relative[1].toLowerCase();
    const amount = raw === "half an" ? 0.5 : /^(an?|one)$/.test(raw) ? 1 : Number(raw);
    const minutes = /^h/i.test(relative[2]) ? amount * 60 : amount;
    due = new Date(now.getTime() + minutes * 60_000);
    name = name.replace(relative[0], " ");
  } else {
    const day = DAY.exec(name);
    const dayWord = day ? day[1].toLowerCase() : "";
    if (day) name = name.replace(day[0], " ");
    const time = AT_TIME.exec(name) || BARE_TIME.exec(name);
    let hour = -1;
    let minute = 0;
    let meridiem = "";
    if (time) {
      hour = Number(time[1]);
      minute = time[2] ? Number(time[2]) : 0;
      meridiem = (time[3] || "").replace(/\./g, "").toLowerCase();
      const valid = minute <= 59 && (meridiem ? hour >= 1 && hour <= 12 : hour <= 23);
      if (valid) {
        name = name.replace(time[0], " ");
        if (meridiem === "pm" && hour < 12) hour += 12;
        if (meridiem === "am" && hour === 12) hour = 0;
        if (!meridiem && dayWord === "tonight" && hour < 12) hour += 12;
      } else {
        hour = -1;
      }
    }
    if (hour < 0 && dayWord === "tomorrow") hour = 9;
    if (hour < 0 && dayWord === "tonight") hour = 20;
    if (hour >= 0) {
      due = new Date(now);
      if (dayWord === "tomorrow") due.setDate(due.getDate() + 1);
      due.setHours(hour, minute, 0, 0);
      if (due.getTime() <= now.getTime()) {
        const later = new Date(due.getTime() + 12 * 60 * 60_000);
        // "at 5" said at 2 pm means 5 pm, not 5 am tomorrow.
        if (!meridiem && hour < 12 && later.getTime() > now.getTime() && later.getDate() === due.getDate()) due = later;
        else due.setDate(due.getDate() + 1);
      }
    }
  }
  if (!due) due = new Date(now.getTime() + 60 * 60_000);
  const cleaned = name.replace(/\s+/g, " ").trim().replace(/\s+(?:at|on|by)$/i, "").replace(/[,;:]+$/g, "").trim();
  return { title: cleaned || title.trim(), dueAt: due.toISOString() };
}

export function detectIntent(text: string, now = new Date()): ToolCall | "confirm" | "cancel" | null {
  const phrase = text.trim().replace(/[.?!]+$/g, "");
  const lower = clean(text);
  if (!lower || lower.length > 400) return null;
  if (/^(yes|yes save|yes save it|confirm|haan|haan save)$/.test(lower)) return "confirm";
  if (/^(no|cancel|nahi|mat save)$/.test(lower)) return "cancel";
  const spoken = tidySpoken(text);
  if (ASK_TIME.test(spoken)) return { tool: "time", args: {} };
  if (ASK_DATE.test(spoken)) return { tool: "date", args: {} };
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

// Words around a city name in a weather question. What is left is the place.
const NOT_PLACE = new RegExp(`(?<![\\p{L}'])(?:${[
  "weather", "mausam", "forecast", "temperature", "report", "update", "outside", "like", "currently", "current",
  "what", "whats", "what's", "how", "hows", "how's", "is", "isn't", "it", "it's", "its", "the", "a", "an",
  "tell", "me", "about", "please", "give", "show", "check", "can", "you", "my", "city", "here", "there",
  "in", "of", "at", "for", "today", "todays", "today's", "now", "right", "tomorrow", "this", "week", "weekend",
  "going", "to", "be", "will", "nova", "hey", "aaj", "kal", "ka", "ki", "ke", "kaisa", "kesa", "kaise", "kya", "hai", "hain", "batao", "bata", "bataen",
].join("|")})(?![\\p{L}'])`, "giu");

export function weatherQuery(text: string): string | null {
  // whisper often writes "whether" for "weather".
  const phrase = tidySpoken(text)
    .replace(/\b(?:whether|wether)\b(?=\s+(?:of|in|at|for|today|now|like|report|forecast|update)\b|$)/g, "weather")
    .replace(/\b(about|the|today's|todays|what's|whats|how's|hows)\s+(?:whether|wether)\b/g, "$1 weather");
  if (/^(?:open|launch|start|search the web for|search for|search)\s+/i.test(phrase)) return null;
  if (!/\b(?:weather|mausam|forecast|temperature)\b/i.test(phrase) && !/موسم/.test(phrase)) return null;
  return phrase.replace(/موسم/g, " ").replace(NOT_PLACE, " ").replace(/[^a-zA-Z \-]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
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
