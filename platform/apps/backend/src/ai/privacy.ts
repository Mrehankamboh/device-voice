import type { GeminiTurn } from "./gemini.client";

export const FREE_TIER_NOTICE = "Free-tier Gemini may let Google use prompts and replies to improve its products. This app does not switch to a paid model. Turn sharing off to keep questions on this computer.";

const SHARING_OFF = "Questions are not sent to Gemini while data sharing is off. " + FREE_TIER_NOTICE;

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
  note?: string;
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
    role: item.role === "assistant" ? "model" as const : "user" as const,
    text: redact(item.text),
  }));
  return {
    system: [
      "You are a personal assistant. Keep replies short. Use the earlier messages in this chat when the user refers to them.",
      `Reply in ${language}. The user's first name is ${input.name.slice(0, 40) || "there"}.`,
      "Do not ask for a password, payment card, or API key.",
      "Answer every question in short sentences. Never reply with JSON or invent a tool.",
      "Use a current public note when it answers the question. If it does not, answer from what you know and say when you are not sure.",
      "Do not ask the user to buy a plan or switch to a paid model.",
      input.note ? `Current public note: ${redact(input.note).slice(0, 500)}` : "",
      memories.length ? `Approved memories: ${memories.join(" | ")}` : "",
    ].filter(Boolean).join(" "),
    contents,
  };
}
