export {};

interface DesktopStatus {
  connected: boolean;
  problem?: string;
  listening: boolean;
  startup: boolean;
  wake: { available: boolean; running: boolean; reason: string };
  voice: { whisper: boolean; piper: boolean; mic: string };
  user: { id: string; name: string; email: string } | null;
}

interface DesktopReply {
  say: string;
  source: string;
  confirm?: { id: string; label: string } | null;
}

declare global {
  interface Window {
    desktop?: {
      minimize: () => void;
      close: () => void;
      turn: (text: string) => Promise<DesktopReply>;
      history: (query?: string) => Promise<Array<{ id: string; title: string; messages: Array<{ role: string; text: string; createdAt?: string }> }>>;
      conversation: (id: string) => Promise<{ id: string; messages: Array<{ role: string; text: string; createdAt?: string }> } | null>;
      memories: () => Promise<Array<{ id: string; note: string }>>;
      addMemory: (note: string) => Promise<unknown>;
      updateMemory: (id: string, note: string) => Promise<unknown>;
      deleteMemory: (id: string) => Promise<unknown>;
      notes: () => Promise<Array<{ id: string; title: string; body: string }>>;
      addNote: (body: string) => Promise<unknown>;
      deleteNote: (id: string) => Promise<unknown>;
      setLanguage: (language: "auto" | "en" | "ur" | "hi") => Promise<unknown>;
      settings: () => Promise<{ language?: string }>;
      setSharing: (enabled: boolean) => Promise<unknown>;
      clearHistory: () => Promise<unknown>;
      deleteAccount: (password: string) => Promise<unknown>;
      reminders: () => Promise<DesktopReply & { rows: Array<{ id: string; title: string; dueAt: string; done: boolean }> }>;
      setReminderDone: (id: string, done: boolean) => Promise<unknown>;
      status: () => Promise<DesktopStatus>;
      setListening: (enabled: boolean) => Promise<{ listening: boolean }>;
      setStartup: (enabled: boolean) => Promise<{ startup: boolean }>;
      interrupt: () => Promise<{ state: string }>;
      transcribe: (bytes: ArrayBuffer) => Promise<{ text: string }>;
      listen: () => Promise<{ text: string }>;
      hear: (bytes: ArrayBuffer) => Promise<{ text: string }>;
      hearWake: (bytes: ArrayBuffer) => Promise<{ text: string }>;
      speak: (text: string) => Promise<{ engine: string; text?: string; audio?: string; detail?: string }>;
      wakeHit: () => Promise<{ shown: boolean }>;
      holdWake: () => Promise<{ holding: boolean }>;
      wakeAck: () => Promise<{ heard: boolean }>;
      releaseWake: () => Promise<DesktopStatus["wake"]>;
      onWake: (listener: () => void) => () => void;
    };
  }
}

declare global {
  /** The app version from package.json, filled in by Vite. */
  const __APP_VERSION__: string;
}
