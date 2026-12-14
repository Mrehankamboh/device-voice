import type { GeminiTurn } from "./gemini.client";

export const FREE_TIER_NOTICE = "Free-tier Gemini may let Google use prompts and replies to improve its products. This app does not switch to a paid model. Turn sharing off to keep questions on this computer.";

const SHARING_OFF = "Questions are not sent to Gemini while data sharing is off. " + FREE_TIER_NOTICE;

function redact(text: string): string {
  return text
    .replace(/AIza[\w-]{10,}/g, "[redacted]")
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
  const language = input.language === "ur" ? "Urdu" : input.language === "hi" ? "Hindi" : "English";
  const memories = input.memories.map(redact).filter((note) => note && note !== "[redacted]").slice(0, 4);
  const contents = input.messages.slice(-6).map((item) => ({
    role: item.role === "assistant" ? "model" as const : "user" as const,
    text: redact(item.text),
  }));
  return {
    system: [
      "You are a personal assistant. Keep replies short.",
      `Reply in ${language}. The user's first name is ${input.name.slice(0, 40) || "there"}.`,
      "Do not ask for a password, payment card, or API key.",
      "If a tool is required, reply with only JSON {\"tool\":\"name\",\"args\":{}} from the approved list.",
      "Never invent a tool, run a shell command, or query the database.",
      "Do not ask the user to buy a plan or switch to a paid model.",
      memories.length ? `Approved memories: ${memories.join(" | ")}` : "",
    ].filter(Boolean).join(" "),
    contents,
  };
}
