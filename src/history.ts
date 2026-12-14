import { redactSecrets } from "./redact.js";

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type ModelMessage = { role: "system" | "user" | "assistant"; content: string };

export function createHistory(limit = 20) {
  const turns: ChatTurn[] = [];
  return {
    add(turn: ChatTurn, secrets: Array<string | undefined> = []) {
      turns.push({ role: turn.role, content: redactSecrets(turn.content, secrets) });
      while (turns.length > limit) turns.shift();
    },
    messages(system: string, secrets: Array<string | undefined> = []): ModelMessage[] {
      return [
        { role: "system", content: system },
        ...turns.map((turn) => ({
          role: turn.role,
          content: redactSecrets(turn.content, secrets),
        })),
      ];
    },
    size() {
      return turns.length;
    },
  };
}
