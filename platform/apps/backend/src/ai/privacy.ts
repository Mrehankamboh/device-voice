import type { GeminiTurn } from "./gemini.client";

// This sentence is shown in Settings. It must stay exactly true about what leaves the computer:
// - sharing off: free-form questions go nowhere (only to a local model on 127.0.0.1, if one is set up);
// - a lookup the user asks for by name (search for, look up, weather, news) sends that request's words to a public site;
// - sharing on: questions also go to free-tier Gemini, and to the public sites above for quick facts.
// The unit test "sharing off keeps a generic question on this computer" checks the first point.
export const FREE_TIER_NOTICE =
  "While sharing is off, questions stay on this computer and are not sent to Gemini or to public lookup sites. "
  + "A lookup you ask for by name (\"search for\", \"look up\", weather, or news) sends only the words of that request to a free public site: DuckDuckGo, Wikipedia, BBC News, or wttr.in. "
  + "With sharing on, questions also go to free-tier Gemini, which may let Google use prompts and replies to improve its products, and to those public sites for quick facts. "
  + "This app does not switch to a paid model.";

// Spoken aloud, so one short sentence. Settings shows the full notice above.
const SHARING_OFF = "That question is not sent to Gemini while data sharing is off. You can turn sharing on in Settings.";

function redact(text: string): string {
  return text
    .replace(/AIza[\w-]{10,}/g, "[redacted]").replace(/AQ\.[\w-]{10,}/g, "[redacted]")
    .replace(/\b(password|passcode|api key|private key)\b[:\s]+\S+/gi, "[redacted]")
    .slice(0, 500);
}

export function geminiRequest(input: {
  share: boolean;
  name: string;
  language: string;
  memories: string[];
  messages: { role: string; text: string }[];
}): { system: string; contents: GeminiTurn[] } | { blocked: string } {
  if (!input.share) return { blocked: SHARING_OFF };
  const language = input.language === "ur"
    ? "Urdu"
    : input.language === "hi"
      ? "Hindi"
      : input.language === "auto"
        ? "the same language as the user's latest message"
        : "English";
  const memories = input.memories.map(redact).filter((note) => note && note !== "[redacted]").slice(0, 4);
  const contents = input.messages.slice(-16).map((item) => ({
    role: item.role === "assistant" || item.role === "model" ? "model" as const : "user" as const,
    text: redact(item.text),
  }));
  return {
    system: [
      "You are a personal assistant. Keep replies short. Use the earlier messages in this chat when the user refers to them.",
      `Reply in ${language}. The user's first name is ${input.name.slice(0, 40) || "there"}.`,
      "Do not ask for a password, payment card, or API key.",
      "Answer every question in short sentences. Never reply with JSON or invent a tool.",
      "Answer from what you know and say when you are not sure.",
      "Do not ask the user to buy a plan or switch to a paid model.",
      memories.length ? `Approved memories: ${memories.join(" | ")}` : "",
    ].filter(Boolean).join(" "),
    contents,
  };
}
