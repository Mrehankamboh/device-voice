export interface LocalCommand {
  say: string;
}

export function parseCommand(text: string, now = new Date()): LocalCommand | null {
  const clean = text.trim().toLowerCase().replace(/[.?!]+$/g, "");
  if (!clean) return null;
  if (/^(what time is it|what's the time|time|waqt|kitna baja)$/.test(clean)) {
    return { say: `It is ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` };
  }
  if (/^(what is the date|what's the date|date|aaj ki date|tareekh)$/.test(clean)) {
    return { say: `Today is ${now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}.` };
  }
  if (/^(who are you|what is your name|tum kon ho)$/.test(clean)) {
    return { say: "I am Voice, running on this computer." };
  }
  return null;
}
