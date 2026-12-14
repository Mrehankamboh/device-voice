export type Role = "user" | "assistant";
export type ThemeMode = "light" | "dark";
export type Screen = "assistant" | "history" | "settings" | "profile";
export type AssistantState = "idle" | "listening" | "processing" | "speaking" | "interrupted" | "error";
export type ConnectionStatus = "connected" | "offline";
export type MicStatus = "ready" | "live" | "denied";

export interface ChatMessage {
  id: string;
  role: Role;
  text: string;
  at: string;
}

export interface Profile {
  id: string;
  name: string;
  email: string;
}

export interface Reminder {
  id: string;
  title: string;
  dueAt: string;
  done: boolean;
}

export interface MemoryItem {
  id: string;
  note: string;
  createdAt: string;
}

export interface AppSettings {
  theme: ThemeMode;
  voiceName: string;
}
