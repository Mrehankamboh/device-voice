export type LocalAction =
  | { kind: "say"; text: string }
  | { kind: "tool"; name: string; args: Record<string, unknown> }
  | { kind: "weather"; place?: string }
  | { kind: "fact"; query: string }
  | { kind: "play"; query: string }
  | { kind: "call"; who: string }
  | { kind: "whatsapp"; who: string; message: string }
  | { kind: "chat"; who: string };

const SITES: Array<[RegExp, string]> = [
  [/\bgoogle maps\b|\bmaps\b/i, "https://maps.google.com"],
  [/\byoutube\b|یوٹیوب/i, "https://www.youtube.com"],
  [/\bgmail\b/i, "https://mail.google.com"],
  [/\bwhatsapp\b/i, "https://web.whatsapp.com"],
  [/\bspotify\b/i, "https://open.spotify.com"],
  [/\bgoogle\b|گوگل/i, "https://www.google.com"],
];

const APPS: Array<[RegExp, string]> = [
  [/\b(notepad|note pad)\b|نوٹ\s*پیڈ/i, "Notepad"],
  [/\b(calculator|calc)\b|کیلکولیٹر/i, "Calculator"],
  [/\bchrome\b|کروم/i, "Google Chrome"],
  [/\bedge\b|ایج/i, "Microsoft Edge"],
  [/\bsettings\b|سیٹنگ/i, "Settings"],
  [/\b(file explorer|explorer)\b|ایکسپلورر/i, "File Explorer"],
];

const CONS: Record<string, string> = {
  क: "ک", ख: "کھ", ग: "گ", घ: "گھ", ङ: "ن",
  च: "چ", छ: "چھ", ज: "ج", झ: "جھ", ञ: "ن",
  ट: "ٹ", ठ: "ٹھ", ड: "ڈ", ढ: "ڈھ", ण: "ن",
  त: "ت", थ: "تھ", द: "د", ध: "دھ", न: "ن",
  प: "پ", फ: "ف", ब: "ب", भ: "بھ", म: "م",
  य: "ی", र: "ر", ल: "ل", व: "و",
  श: "ش", ष: "ش", स: "س", ह: "ہ",
  क़: "ق", ख़: "خ", ग़: "غ", ज़: "ز", फ़: "ف", ड़: "ڑ", ढ़: "ڑھ",
};
const INDEP: Record<string, string> = {
  अ: "ا", आ: "آ", इ: "ا", ई: "ای", उ: "ا", ऊ: "او",
  ए: "اے", ऐ: "اے", ओ: "او", औ: "او", ऋ: "ر",
};
const MATRA: Record<string, string> = {
  "ा": "ا", "ि": "", "ी": "ی", "ु": "", "ू": "و", "े": "ے", "ै": "ے", "ो": "و", "ौ": "و", "ॉ": "ا", "ृ": "",
};

export function devanagariToUrdu(text: string): string {
  if (!/[\u0900-\u097F]/.test(text)) return text;
  let out = "";
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "्" || ch === "़") continue;
    if (ch === "ं" || ch === "ँ") {
      out += "ن";
      continue;
    }
    if (ch === "ई" && out.endsWith("و")) {
      out += "ی";
      continue;
    }
    if (MATRA[ch] !== undefined) {
      out += MATRA[ch];
      continue;
    }
    if (INDEP[ch]) {
      out += INDEP[ch];
      continue;
    }
    if (CONS[ch]) {
      out += CONS[ch];
      continue;
    }
    out += ch;
  }
  return out;
}

export function cleanHeard(text: string): string {
  return devanagariToUrdu(text)
    .replace(/یوٹیوب\s*کھول\S*|يونيوب/g, "youtube kholo")
    .replace(/^(?:یوٹیم|یوٹیوب|youtube)[?؟.!]*$/i, "youtube kholo")
    .replace(/اگلا\s*گانا|اگلی\s*گانا|گانا\s*بدل\S*/g, "next song")
    .replace(/گانا\s*چلا\S*|گانا\s*بجا\S*/g, "song play")
    .replace(/کوئ?ی\s*بھی\s*(?:گانا|سانگ|سنگ)/g, "song play")
    .replace(/نوٹ\s*پیڈ\s*کھول\S*/g, "notepad kholo")
    .replace(/کروم\s*کھول\S*/g, "chrome kholo")
    .replace(/سیٹنگ\S*\s*کھول\S*/g, "settings kholo")
    .replace(/گوگل\s*کھول\S*/g, "google kholo")
    .replace(/واٹس\s*ایپ\s*کھول\S*/g, "whatsapp kholo")
    .replace(/کو\s*کال\s*کرو/g, " ko call karo")
    .replace(/کو\s*واٹس\s*ایپ\s*(?:پر|پے)\s*/g, " ko whatsapp par ")
    .replace(/آواز\s*بڑھا\S*|والیوم\s*بڑھا\S*/g, "volume up")
    .replace(/آواز\s*کم\S*|والیوم\s*کم\S*/g, "volume down")
    .replace(/وقت\s*کیا\S*|ٹائم/g, "time")
    .replace(/موسم\s*بتا\S*/g, "weather")
    .replace(/\b(note[\s-]*pad|not[\s-]*pad|node[\s-]*pad)\b/gi, "notepad")
    .replace(/\b(khulo|kolo|colo|khola)\b/gi, "kholo")
    .replace(/\b(crome|krome|krom)\b/gi, "chrome")
    .replace(/\s+/g, " ")
    .trim();
}

export function localAction(text: string, now = new Date()): LocalAction | null {
  const raw = cleanHeard(text);
  if (!raw) return null;
  const watch = /youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})/i.exec(raw);
  if (watch) return { kind: "play", query: `__id__${watch[1]}` };
  if (/\b(who are you|tum kaun|aap kaun)\b/i.test(raw) || /تم کون|آپ کون/.test(raw)) {
    return {
      kind: "say",
      text: "I'm your voice assistant on this PC. I can open apps, change the YouTube song, call a saved contact, send a WhatsApp message, tell the weather, and answer a short fact.",
    };
  }
  // Commands that carry free text (a message, a song, a name) run before the time/date/weather questions,
  // so a word like "time" inside a message or a song title does not hijack the sentence.
  if (matchNext(raw)) return { kind: "play", query: "__next__" };
  const play = matchPlay(raw);
  if (play) return { kind: "play", query: play };
  const reach = matchReach(raw);
  if (reach) return reach;
  const site = matchSite(raw);
  if (site) return { kind: "tool", name: "open_url", args: { url: site } };
  const search = /^(?:google|search)\s+(.+)$/i.exec(raw);
  if (search) {
    const query = search[1].replace(/[?.!]/g, "").trim().slice(0, 160);
    if (query) return { kind: "tool", name: "open_url", args: { url: `https://www.google.com/search?q=${encodeURIComponent(query)}` } };
  }
  if (isTimeQuestion(raw)) {
    const clock = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return { kind: "say", text: `The time is ${clock}.` };
  }
  if (isDateQuestion(raw)) {
    const day = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    return { kind: "say", text: `Today is ${day}.` };
  }
  const weather = matchWeather(raw);
  if (weather) return weather;
  const fact = matchFact(raw);
  if (fact) return { kind: "fact", query: fact };
  if ((/\b(volume|awaaz|awaz)\b/i.test(raw) || /والیوم|آواز/.test(raw)) && (/\b(up|barha|zyada|increase)\b/i.test(raw) || /بڑھا|زیادہ/.test(raw))) {
    return { kind: "tool", name: "volume", args: { steps: 5 } };
  }
  if ((/\b(volume|awaaz|awaz)\b/i.test(raw) || /والیوم|آواز/.test(raw)) && (/\b(down|kam|decrease|lower)\b/i.test(raw) || /کم کرو|کم کر/.test(raw))) {
    return { kind: "tool", name: "volume", args: { steps: -5 } };
  }
  const app = matchOpen(raw);
  if (app) return { kind: "tool", name: "open_app", args: { name: app } };
  return null;
}

function question(raw: string): string {
  return raw
    .replace(/[?.!۔؟]/g, " ")
    .replace(/^(?:please|plz|zara|ok|okay|hey|abhi)\s+/i, "")
    .replace(/\s+(?:please|plz|batao|bata do|bataen|batayen|bataiye|بتاؤ|بتائیں)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

const TIME_QUESTIONS: RegExp[] = [
  /^(?:the\s+|current\s+)?time(?:\s+now)?$/i,
  /^what(?:'s|\s+is)?\s+(?:the\s+)?(?:current\s+)?time(?:\s+(?:now|right now|is it))?$/i,
  /^what\s+time\s+is\s+it(?:\s+(?:now|right now))?$/i,
  /^(?:tell\s+me|say)\s+the\s+time$/i,
  /^(?:abhi\s+)?(?:kya\s+)?(?:time|waqt|wakt)\s+(?:kya\s+)?(?:hai|hua|hua hai|ho gaya|hoa|he)$/i,
  /^(?:time|waqt|wakt)\s+(?:kya|kia)$/i,
  /^(?:abhi\s+)?kitne\s+baje(?:\s+(?:hain|hai|hen|hue|hue hain))?$/i,
  /^time\s*(?:کیا\s*)?(?:ہے|ہوا|ہو\s*گیا)?$/,
  /^(?:ابھی\s*)?کتنے\s*بجے\s*(?:ہیں|ہے|ہوئے)?$/,
];

const DATE_QUESTIONS: RegExp[] = [
  /^(?:today'?s\s+)?date(?:\s+today)?$/i,
  /^what(?:'s|\s+is)\s+(?:the\s+|today'?s\s+)?date(?:\s+today)?$/i,
  /^what\s+(?:day|date)\s+is\s+(?:it|today)(?:\s+today)?$/i,
  /^(?:aaj\s+)?(?:ki\s+)?(?:date|tareekh|tarikh)(?:\s+(?:kya|kia)\s+(?:hai|he))?$/i,
  /^aaj\s+(?:kya|kia|kaunsi|konsi)\s+(?:date|tareekh|tarikh)\s+(?:hai|he)$/i,
  /^(?:آج\s*کی\s*)?تاریخ\s*(?:کیا\s*ہے)?$/,
  /^آج\s*کیا\s*تاریخ\s*ہے$/,
];

export function isTimeQuestion(raw: string): boolean {
  const line = question(raw);
  return TIME_QUESTIONS.some((pattern) => pattern.test(line));
}

export function isDateQuestion(raw: string): boolean {
  const line = question(raw);
  return DATE_QUESTIONS.some((pattern) => pattern.test(line));
}

export function matchWeather(raw: string): { kind: "weather"; place?: string } | null {
  const line = question(raw);
  const place = (value: string | undefined) => {
    const clean = (value ?? "").replace(/\b(today|now|right now|aaj)\b/gi, " ").replace(/\s+/g, " ").trim();
    return clean && clean.length <= 60 && /^[\p{L}\p{N} .,'-]+$/u.test(clean) ? clean : undefined;
  };
  const withPlace = (value: string | undefined) => {
    const where = place(value);
    return where ? { kind: "weather" as const, place: where } : { kind: "weather" as const };
  };
  if (/^(?:aaj\s+ka\s+|آج\s*کا\s*)?(?:weather|mausam|موسم)(?:\s+(?:today|now|kya hai|kaisa hai|kaisa he|kesa hai|کیسا ہے|کیا ہے|\S+ ہے|بتا\S*))?$/i.test(line)) return { kind: "weather" };
  if (/^(?:what(?:'s|\s+is)|how(?:'s|\s+is))\s+the\s+weather(?:\s+like)?(?:\s+(?:today|now|outside))?$/i.test(line)) return { kind: "weather" };
  const asked = /^(?:what(?:'s|\s+is)|how(?:'s|\s+is))\s+the\s+weather(?:\s+like)?\s+(?:in|at|for)\s+(.+)$/i.exec(line);
  if (asked) return withPlace(asked[1]);
  const named = /^weather\s+(?:in|of|for|at)\s+(.+)$/i.exec(line);
  if (named) return withPlace(named[1]);
  const urdu = /^(.+?)\s+(?:ka|mein|main)\s+mausam(?:\s+(?:kya hai|kaisa hai|kesa hai))?$/i.exec(line);
  if (urdu && !/^aaj$/i.test(urdu[1])) return withPlace(urdu[1]);
  return null;
}

export type ConfirmAnswer = "yes" | "no" | null;

export function confirmAnswer(text: string): ConfirmAnswer {
  const line = text.toLowerCase().replace(/[?.!,۔؟]/g, " ").replace(/\s+/g, " ").trim();
  if (/^(?:yes|yeah|yep|yup|ok|okay|sure|haan|han|haa|haan ji|ji|jee|ji haan|ji han|jee haan|send|send it|haan bhejo|bhej do|call|call karo|do it|go ahead|confirm|open|open it|ہاں|جی|جی ہاں|ہاں جی|بھیج دو)$/.test(line)) return "yes";
  if (/^(?:no|nope|nah|cancel|cancel it|stop|don't|do not|nahi|nahin|nai|na|mat|mat karo|mat bhejo|rehne do|rehnay do|نہیں|نہ|رہنے دو|مت بھیجو)$/.test(line)) return "no";
  return null;
}

function matchNext(raw: string): boolean {
  if (/^(?:change|badlo)\s+(?:the\s+)?(?:song|gaana|gana)\s+\S+/i.test(raw)) return false;
  return (
    /^(?:next|agla|agli|dusra|dosra|change|badlo|skip)(?:\s+(?:the\s+)?(?:song|gaana|gana|music))?$/i.test(raw) ||
    /^(?:next song|agla gaana|agla gana|dusra song|dusra gaana|song change|gaana badlo|song badlo)$/i.test(raw) ||
    /اگلا گانا|دوسرا گانا|گانا بدل|अगला गाना|गाना बदलो/.test(raw)
  );
}

function matchPlay(raw: string): string | null {
  const named = /^(?:change|badlo)\s+(?:the\s+)?(?:song|gaana|gana)\s+(?:to\s+)?(.+)$/i.exec(raw);
  if (named) {
    const name = named[1].replace(/[?.!]/g, "").trim();
    if (name && !/^(?:song|gaana|gana|music)$/i.test(name)) return name.slice(0, 80);
  }
  if (/song play/i.test(raw)) return "popular songs";
  if (
    /^(?:please\s+)?(?:play|chalao|bajao|baja)\s+(?:a\s+|the\s+)?(?:song|gaana|gana|music)(?:\s+on\s+youtube)?$/i.test(raw) ||
    /^(?:song|gaana|gana|music)\s+(?:play|chalao|bajao)(?:\s+karo)?$/i.test(raw) ||
    /گانا\s*چلا|گانا\s*بجا|کوئ?ی\s*بھی\s*(?:گانا|سانگ|سنگ)/.test(raw)
  ) {
    return "popular songs";
  }
  if (/\b(play|chalao|bajao)\b/i.test(raw) && /\b(song|gaana|gana|music|youtube)\b/i.test(raw)) {
    const name = raw
      .replace(/\b(please|now|just|play|chalao|bajao|karo|kardo|song|gaana|gana|music|on|youtube|a|an|the|any|some|koi|bhi|ko|par)\b/gi, " ")
      .replace(/[?.!۔؟]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return name.slice(0, 80) || "popular songs";
  }
  const direct = /^(?:please\s+)?play\s+(.+)$/i.exec(raw);
  if (!direct) return null;
  const name = direct[1].replace(/\b(song|on youtube|please|any|some|now)\b/gi, " ").replace(/[?.!۔؟]/g, "").replace(/\s+/g, " ").trim();
  if (!name || /^(?:song|gaana|music)$/i.test(name)) return "popular songs";
  if (name.length > 80) return null;
  return name;
}

function matchReach(raw: string): LocalAction | null {
  if (/\b(song|gaana|gana|youtube|music)\b/i.test(raw)) return null;
  const chat = matchChat(raw);
  if (chat) return { kind: "chat", who: chat };
  const wa =
    /^(.+?)\s+ko\s+whatsapp\s+(?:(?:pe|par|per|pay)\s+)?(.+)$/i.exec(raw) ||
    /^whatsapp\s+(?:(?:pe|par|per|pay)\s+)?(.+?)\s+ko\s+(.+)$/i.exec(raw) ||
    /^(?:message|text)\s+(.+?)\s+(?:on\s+whatsapp|whatsapp)\s+(.+)$/i.exec(raw);
  if (wa) {
    const who = wa[1].replace(/\b(please|message|whatsapp)\b/gi, " ").replace(/\s+/g, " ").trim();
    const message = wa[2].replace(/^(?:saying|say|that|message|likho|bhejo|karo)\s+/i, "").replace(/\s+\b(bhejo|likho)$/i, "").trim();
    if (who && message) return { kind: "whatsapp", who, message: message.slice(0, 400) };
  }
  // A call needs an explicit call verb: "call X", "dial X", "X ko call karo", "X ko phone karo/lagao".
  // The word "phone" alone (for example "phone number ... save karo") never dials.
  const line = raw.replace(/[?.!۔؟]+$/g, "").trim();
  const call =
    /^(?:please\s+)?(?:call|dial)\s+(.+)$/i.exec(line) ||
    /^(.+?)\s+ko\s+(?:call|phone|dial)\s+(?:karo|kardo|kar do|lagao|milao)$/i.exec(line) ||
    /^(.+?)\s+dial\s+karo$/i.exec(line) ||
    /^(.+?)\s+(?:call|phone)\s+(?:karo|kardo|kar do|lagao|milao)$/i.exec(line);
  if (!call) return null;
  let who = call[1].replace(/\b(please|ko)\b/gi, " ").replace(/\s+/g, " ").trim();
  if (/^\+?\d[\d\s().-]*$/.test(who)) who = who.replace(/[\s().-]/g, "");
  if (!who) return null;
  return { kind: "call", who: who.slice(0, 80) };
}

function matchChat(raw: string): string | null {
  const line = raw.replace(/[?.!]/g, " ").replace(/\s+/g, " ").trim();
  const found =
    /^(?:please\s+)?(?:write|type|search|likho|likh)\s+(.+?)\s+(?:of|in|on|into|mein|main|me)\s+(?:the\s+)?whatsapp(?:\s+search(?:\s+bar)?)?$/i.exec(line) ||
    /^(.+?)\s+(?:of|in|on|into)\s+(?:the\s+)?whatsapp\s+search(?:\s+bar)?$/i.exec(line) ||
    /^(?:please\s+)?open\s+(?:the\s+)?(.+?)\s+chat(?:\s+in\s+whatsapp)?$/i.exec(line) ||
    /^(?:please\s+)?open\s+(?:the\s+)?(.+?)\s+(?:in|on)\s+whatsapp$/i.exec(line) ||
    /^chat\s+with\s+(.+)$/i.exec(line) ||
    /^whatsapp\s+(?:pe|par|per|pay\s+)?(.+?)\s+(?:ki\s+)?chat(?:\s+kholo)?$/i.exec(line) ||
    /^(.+?)\s+ki\s+(?:whatsapp\s+)?chat\s+kholo$/i.exec(line) ||
    /^whatsapp\s+(?:mein|main|me|par|pe)\s+(.+?)\s+(?:dhundo|kholo|likho|search karo)$/i.exec(line);
  let chunk = found?.[1] ?? "";
  if (!chunk && /\blikho$/i.test(line) && /\bwhatsapp\b/i.test(line)) {
    chunk = line.replace(/^whatsapp\s+/i, "").replace(/\blikho$/i, "");
  }
  if (!chunk) return null;
  const name = chunk
    .replace(/\b(the|a|an|chat|chats|in|on|of|into|whatsapp|please|ki|ka|ke|mein|main|me|search|bar|bahar|baahar|likho|likh|type|write|kholo|open|k)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!name || name.length > 80 || /^whatsapp$/i.test(name)) return null;
  return name;
}

function matchSite(raw: string): string | null {
  const named = openPhrase(raw);
  if (!named) return null;
  for (const [pattern, url] of SITES) {
    if (pattern.test(named) || pattern.test(raw)) return url;
  }
  return null;
}

function matchFact(raw: string): string | null {
  const lead = /^(?:what is|who is|what's|tell me about|details of|detail|batao|bata)\s+(.+)$/i.exec(raw);
  const tail = /^(.+?)\s+(?:kya hai|kya hota hai|ke bare mein|ke baare mein|ke bare me)$/i.exec(raw);
  const query = (lead?.[1] ?? tail?.[1] ?? "").replace(/[?.!]/g, "").trim();
  if (!query || query.length > 160) return null;
  return query;
}

function openPhrase(raw: string): string | null {
  const named =
    /^(?:please\s+)?(?:open|launch|start|kholo|khol)\s+(.+)$/i.exec(raw) ||
    /^(.+?)\s+(?:kholo|khol do|open karo)$/i.exec(raw) ||
    /^(?:کھولو|کھول)\s+(.+)$/.exec(raw) ||
    /^(.+?)\s+کھولو$/.exec(raw);
  if (!named) return null;
  return named[1].replace(/\b(app|ko|please|the)\b/gi, " ").replace(/\s+/g, " ").trim();
}

function matchOpen(raw: string): string | null {
  const phrase = openPhrase(raw);
  if (!phrase) return null;
  for (const [pattern, name] of APPS) {
    if (pattern.test(phrase) || pattern.test(raw)) return name;
  }
  const cleaned = phrase.replace(/[?.!]/g, "").trim();
  if (!cleaned || cleaned.length > 80) return null;
  return cleaned;
}
