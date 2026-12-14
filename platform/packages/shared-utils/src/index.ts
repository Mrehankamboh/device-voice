import type {
  AssistantState,
  ChatMessage,
  ConnectionStatus,
  MicStatus,
  Role,
  ThemeMode,
} from "@voice/shared-types";

export const space = { xs: 4, sm: 8, md: 16, lg: 24, xl: 40 } as const;

export const type = {
  display: 28,
  title: 20,
  body: 15,
  caption: 12,
} as const;

export const palette: Record<ThemeMode, Record<string, string>> = {
  dark: {
    bg: "#10120f",
    surface: "#1a1e18",
    line: "#2c3328",
    text: "#f3f1e8",
    muted: "#a3aa9a",
    accent: "#d7f25b",
    accentText: "#172000",
    danger: "#ffb4a8",
    warn: "#e6c15a",
  },
  light: {
    bg: "#f4f1e8",
    surface: "#fffdf8",
    line: "#e2dccb",
    text: "#1c1a14",
    muted: "#6d685c",
    accent: "#1f3d18",
    accentText: "#f4f1e8",
    danger: "#8d2b1f",
    warn: "#8a6414",
  },
};

export function cssVars(theme: ThemeMode): Record<string, string> {
  const colors = palette[theme];
  return {
    "--bg": colors.bg,
    "--surface": colors.surface,
    "--line": colors.line,
    "--text": colors.text,
    "--muted": colors.muted,
    "--accent": colors.accent,
    "--accent-text": colors.accentText,
    "--danger": colors.danger,
    "--warn": colors.warn,
  };
}

export const previewClock = {
  listeningMs: 2200,
  processingMs: 850,
  speakingMs: 1500,
  interruptedMs: 640,
} as const;

export const stateLabel: Record<AssistantState, string> = {
  idle: "Idle",
  listening: "Listening",
  processing: "Processing",
  speaking: "Speaking",
  interrupted: "Interrupted",
  error: "Error",
};

export function micStatusFor(state: AssistantState, denied: boolean): MicStatus {
  if (denied) return "denied";
  if (state === "listening") return "live";
  return "ready";
}

export function connectionLabel(status: ConnectionStatus): string {
  return status === "connected" ? "Connected" : "Offline";
}

export function micLabel(status: MicStatus): string {
  if (status === "live") return "Mic live";
  if (status === "denied") return "Mic blocked";
  return "Mic ready";
}

export function barHeights(state: AssistantState, tick: number): number[] {
  return Array.from({ length: 12 }, (_, index) => {
    if (state !== "listening" && state !== "speaking" && state !== "processing") return 0.18;
    const wave = Math.sin(tick * 0.9 + index * 0.65);
    const amount = state === "processing" ? 0.28 : state === "speaking" ? 0.82 : 0.62;
    return 0.18 + ((wave + 1) / 2) * amount;
  });
}

let sequence = 0;

export function nextMessageId(role: Role): string {
  sequence += 1;
  return `${role}-${sequence}`;
}

export function formatClock(date: Date): string {
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function appendMessage(messages: ChatMessage[], role: Role, text: string, at: string): ChatMessage[] {
  return [...messages, { id: nextMessageId(role), role, text, at }];
}
