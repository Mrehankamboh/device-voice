export const SILENCE_LIMIT_MS = 20_000;

export function onSilence(state: { listening: boolean; silenceMs: number; transcript: string }, limitMs = SILENCE_LIMIT_MS): {
  listening: boolean;
  send: string | null;
} {
  if (!state.listening) return { listening: false, send: null };
  if (state.silenceMs < limitMs) return { listening: true, send: null };
  const text = state.transcript.trim();
  if (!text) return { listening: false, send: null };
  return { listening: false, send: text };
}
