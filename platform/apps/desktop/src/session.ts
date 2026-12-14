import { useEffect, useRef, useState } from "react";
import type { AssistantState, ChatMessage, ConnectionStatus, Screen, ThemeMode } from "@voice/shared-types";
import { appendMessage, formatClock, micStatusFor } from "@voice/shared-utils";

export interface ReminderRow {
  id: string;
  title: string;
  dueAt: string;
  done: boolean;
}

function speakWindows(text: string) {
  if (!("speechSynthesis" in window)) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-US";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

async function recordWav(stop: AbortSignal): Promise<ArrayBuffer> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  processor.onaudioprocess = (event) => {
    chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  };
  source.connect(processor);
  processor.connect(context.destination);
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 2500);
    stop.addEventListener("abort", () => {
      window.clearTimeout(timer);
      resolve();
    });
  });
  processor.disconnect();
  source.disconnect();
  stream.getTracks().forEach((track) => track.stop());
  const rate = context.sampleRate;
  await context.close();
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const pcm = new Int16Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    for (let index = 0; index < chunk.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, chunk[index]));
      pcm[offset] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      offset += 1;
    }
  }
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const write = (at: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(at + index, value.charCodeAt(index));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  new Int16Array(buffer, 44).set(pcm);
  return buffer;
}

export function usePreviewSession() {
  const [screen, setScreen] = useState<Screen>("assistant");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [state, setState] = useState<AssistantState>("idle");
  const [connection, setConnection] = useState<ConnectionStatus>("offline");
  const [listeningEnabled, setListeningEnabled] = useState(true);
  const [startup, setStartup] = useState(false);
  const [wake, setWake] = useState("Checking wake word.");
  const [voiceNote, setVoiceNote] = useState("Piper speaks when it is installed.");
  const [notice, setNotice] = useState("");
  const [reminders, setReminders] = useState<ReminderRow[]>([]);
  const [reminderTitle, setReminderTitle] = useState("");
  const [memories, setMemories] = useState<Array<{ id: string; note: string }>>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [editingMemory, setEditingMemory] = useState<string | null>(null);
  const [notes, setNotes] = useState<Array<{ id: string; title: string; body: string }>>([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [language, setLanguageState] = useState<"en" | "ur" | "hi">("en");
  const [sharePrompts, setSharePrompts] = useState(false);
  const [accountPassword, setAccountPassword] = useState("");
  const [confirm, setConfirm] = useState<{ id: string; label: string } | null>(null);
  const [historyQuery, setHistoryQuery] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const stopRecord = useRef<AbortController | null>(null);
  const micRef = useRef<() => Promise<void>>(async () => undefined);
  const [profile, setProfile] = useState<{ id: string; name: string; email: string } | null>(null);

  async function refresh() {
    if (!window.desktop) {
      setConnection("offline");
      setWake("Wake word runs in the desktop app.");
      return;
    }
    const status = await window.desktop.status();
    setConnection(status.connected ? "connected" : "offline");
    setProfile(status.user);
    setListeningEnabled(status.listening);
    setStartup(status.startup);
    setWake(status.wake.reason);
    setVoiceNote(status.voice.piper ? "Piper is ready." : "Piper is not installed. Windows will speak the reply.");
    const saved = await window.desktop.reminders();
    setReminders(saved.rows);
    const due = saved.rows.find((row) => !row.done && new Date(row.dueAt).getTime() <= Date.now());
    if (due) setNotice(`Reminder: ${due.title}`);
    setMemories(await window.desktop.memories());
    setNotes(await window.desktop.notes());
    const past = await window.desktop.history();
    const lines = past.flatMap((item) => item.messages.map((message) => ({
      id: `${item.id}-${message.text.slice(0, 12)}`,
      role: message.role === "assistant" ? "assistant" as const : "user" as const,
      text: message.text,
      at: item.title,
    })));
    if (lines.length) setMessages(lines.slice(-20));
  }

  useEffect(() => {
    void refresh();
    const stop = window.desktop?.onWake(() => {
      void micRef.current();
    });
    return () => stop?.();
  }, []);

  async function speak(text: string) {
    if (window.desktop?.speak) {
      const result = await window.desktop.speak(text);
      if (result.engine === "piper" && result.audio) {
        const player = new Audio(`data:audio/wav;base64,${result.audio}`);
        audio.current = player;
        await player.play();
        return;
      }
      if (result.detail) setVoiceNote(result.detail);
    }
    speakWindows(text);
  }

  function stopPlayback() {
    stopRecord.current?.abort();
    audio.current?.pause();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  async function ask(text: string) {
    const at = formatClock(new Date());
    setMessages((current) => appendMessage(current, "user", text, at));
    setState("processing");
    setNotice("");
    try {
      if (!window.desktop?.turn) throw new Error("Open the desktop app to run this.");
      const result = await window.desktop.turn(text);
      setConfirm(result.confirm || null);
      setMessages((current) => appendMessage(current, "assistant", result.say, at));
      setState("speaking");
      await speak(result.say);
      setState("idle");
      if (result.say.startsWith("Reminder")) {
        const saved = await window.desktop.reminders();
        setReminders(saved.rows);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "The assistant could not answer.";
      setNotice(message);
      setState("error");
    }
  }

  async function onMic() {
    if (!listeningEnabled) {
      setState("error");
      setNotice("Listening is off.");
      return;
    }
    if (state === "listening" || state === "speaking" || state === "processing") {
      stopPlayback();
      await window.desktop?.interrupt();
      setState("interrupted");
      setNotice("Stopped.");
      window.setTimeout(() => {
        setState("idle");
        setNotice("");
      }, 600);
      return;
    }
    setState("listening");
    setNotice("");
    const controller = new AbortController();
    stopRecord.current = controller;
    try {
      const wav = await recordWav(controller.signal);
      if (controller.signal.aborted) return;
      if (!window.desktop?.transcribe) throw new Error("Speech recognition runs in the desktop app.");
      const heard = await window.desktop.transcribe(wav);
      if (!heard.text) throw new Error("No speech was heard.");
      await ask(heard.text);
    } catch (error) {
      if (controller.signal.aborted) return;
      setNotice(error instanceof Error ? error.message : "The microphone could not be used.");
      setState("error");
    }
  }

  function onSend() {
    const text = draft.trim();
    if (!text) {
      setState("error");
      setNotice("Write a message first.");
      return;
    }
    setDraft("");
    void ask(text);
  }

  async function addReminder() {
    const title = reminderTitle.trim();
    if (!title || !window.desktop) return;
    await ask(`remind me to ${title}`);
    setReminderTitle("");
  }

  async function toggleReminder(row: ReminderRow) {
    if (!window.desktop) return;
    await window.desktop.setReminderDone(row.id, !row.done);
    const saved = await window.desktop.reminders();
    setReminders(saved.rows);
  }

  micRef.current = onMic;

  return {
    screen,
    setScreen,
    theme,
    setTheme,
    messages,
    draft,
    onDraft: (value: string) => {
      setDraft(value);
      if (state === "error") {
        setState("idle");
        setNotice("");
      }
    },
    state,
    notice,
    connection,
    mic: micStatusFor(state, !listeningEnabled),
    listeningEnabled,
    startup,
    wake,
    voiceNote,
    reminders,
    reminderTitle,
    memories,
    memoryDraft,
    setMemoryDraft,
    notes,
    noteDraft,
    setNoteDraft,
    language,
    confirm,
    historyQuery,
    setHistoryQuery,
    searchHistory: async () => {
      if (!window.desktop) return;
      const past = await window.desktop.history(historyQuery);
      const lines = past.flatMap((item) => item.messages.map((message) => ({
        id: `${item.id}-${message.text.slice(0, 12)}`,
        role: message.role === "assistant" ? "assistant" as const : "user" as const,
        text: message.text,
        at: item.title,
      })));
      setMessages(lines.slice(-20));
    },
    addMemory: async () => {
      const note = memoryDraft.trim();
      if (!note || !window.desktop) return;
      if (editingMemory) await window.desktop.updateMemory(editingMemory, note);
      else await window.desktop.addMemory(note);
      setEditingMemory(null);
      setMemoryDraft("");
      setMemories(await window.desktop.memories());
    },
    beginEditMemory: (id: string, note: string) => {
      setEditingMemory(id);
      setMemoryDraft(note);
    },
    editMemory: async (id: string, note: string) => {
      if (!window.desktop) return;
      await window.desktop.updateMemory(id, note);
      setMemories(await window.desktop.memories());
    },
    deleteMemory: async (id: string) => {
      if (!window.desktop) return;
      await window.desktop.deleteMemory(id);
      setMemories(await window.desktop.memories());
    },
    addNote: async () => {
      const body = noteDraft.trim();
      if (!body || !window.desktop) return;
      await window.desktop.addNote(body);
      setNoteDraft("");
      setNotes(await window.desktop.notes());
    },
    deleteNote: async (id: string) => {
      if (!window.desktop) return;
      await window.desktop.deleteNote(id);
      setNotes(await window.desktop.notes());
    },
    sharePrompts,
    accountPassword,
    setAccountPassword,
    setSharing: async (enabled: boolean) => {
      setSharePrompts(enabled);
      if (!window.desktop) return;
      await window.desktop.setSharing(enabled);
    },
    clearHistory: async () => {
      if (!window.desktop) return;
      await window.desktop.clearHistory();
      setMessages([]);
    },
    deleteAccount: async () => {
      if (!window.desktop || accountPassword.length < 4) return;
      await window.desktop.deleteAccount(accountPassword);
      setAccountPassword("");
      setProfile(null);
      setMessages([]);
      setConnection("offline");
    },
    setLanguage: async (next: "en" | "ur" | "hi") => {
      setLanguageState(next);
      if (!window.desktop) return;
      await window.desktop.setLanguage(next);
    },
    allowPending: () => ask("yes"),
    cancelPending: () => ask("no"),
    setReminderTitle,
    profile,
    onMic,
    onSend,
    addReminder,
    toggleReminder,
    setListening: async (enabled: boolean) => {
      const next = await window.desktop?.setListening(enabled);
      setListeningEnabled(next?.listening ?? enabled);
      if (!enabled) stopPlayback();
    },
    setStartup: async (enabled: boolean) => {
      const next = await window.desktop?.setStartup(enabled);
      setStartup(next?.startup ?? enabled);
    },
    refresh,
  };
}
