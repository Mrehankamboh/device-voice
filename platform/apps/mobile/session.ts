import { useEffect, useRef, useState } from "react";
import { AppState, Linking, Platform } from "react-native";
import type { AssistantState, ChatMessage, ConnectionStatus, Screen, ThemeMode } from "@voice/shared-types";
import { appendMessage, formatClock, micStatusFor } from "@voice/shared-utils";
import { createApi, type ApiDevice, type ApiHistoryItem, type ApiReminder, type ApiUser } from "./api";
import { playWav, recordSpeech, requestMicrophone, setAndroidListening, speakOnDevice, stopCapture, stopSpeech } from "./capture";
import { listeningDecision, type AppActivity, type MicPermission, type PhonePlatform } from "./platform";
import { loadRefresh, loadToken, saveRefresh, saveToken } from "./storage";
import { nativeCapture } from "voice-capture";

const api = createApi(process.env.EXPO_PUBLIC_API_URL || "http://127.0.0.1:3040", __DEV__ ? "development" : "production");

function phonePlatform(): PhonePlatform {
  if (Platform.OS === "android" || Platform.OS === "ios") return Platform.OS;
  return "web";
}

export function usePhoneSession() {
  const platform = phonePlatform();
  const [screen, setScreen] = useState<Screen>("assistant");
  const [theme, setThemeState] = useState<ThemeMode>("dark");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [history, setHistory] = useState<ApiHistoryItem[]>([]);
  const [opened, setOpened] = useState<ApiHistoryItem | null>(null);
  const [reminders, setReminders] = useState<ApiReminder[]>([]);
  const [memories, setMemories] = useState<Array<{ id: string; note: string }>>([]);
  const [notes, setNotes] = useState<Array<{ id: string; title: string; body: string }>>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [language, setLanguageState] = useState<"en" | "ur" | "hi">("en");
  const [sharePrompts, setSharePrompts] = useState(false);
  const [accountPassword, setAccountPassword] = useState("");
  const [confirm, setConfirm] = useState<{ id: string; label: string } | null>(null);
  const [devices, setDevices] = useState<ApiDevice[]>([]);
  const [draft, setDraft] = useState("");
  const [reminderTitle, setReminderTitle] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [user, setUser] = useState<ApiUser | null>(null);
  const [state, setState] = useState<AssistantState>("idle");
  const [connection, setConnection] = useState<ConnectionStatus>("offline");
  const [permission, setPermission] = useState<MicPermission>("prompt");
  const [listeningEnabled, setListeningEnabled] = useState(true);
  const [foregroundService, setForegroundService] = useState(false);
  const [appState, setAppState] = useState<AppActivity>("active");
  const [notice, setNotice] = useState("");
  const [voiceNote, setVoiceNote] = useState("Piper speaks from this computer when it is installed. Otherwise this phone speaks.");
  const [tick, setTick] = useState(0);
  const conversationId = useRef<string | undefined>(undefined);
  const stopRecord = useRef<AbortController | null>(null);
  const player = useRef<{ pause?: () => void } | null>(null);

  const decision = listeningDecision({
    platform,
    appState,
    listeningEnabled,
    permission,
    foregroundService,
    wakeModelInstalled: nativeCapture()?.wakeModelInstalled() ?? false,
  });

  async function refresh(signedIn: ApiUser) {
    setUser(signedIn);
    setConnection("connected");
    const [settings, rows, past, savedDevices, voice, savedMemories, savedNotes] = await Promise.all([
      api.settings(),
      api.reminders(),
      api.history(),
      platform === "web" ? api.devices() : api.syncDevice(platform, platform === "android" ? "Android phone" : "iPhone"),
      api.voiceStatus(),
      api.memories(),
      api.notes(),
    ]);
    setThemeState(settings.theme);
    if (settings.language === "ur" || settings.language === "hi") setLanguageState(settings.language);
    setSharePrompts(Boolean(settings.sharePrompts));
    setReminders(rows);
    const due = rows.find((row) => !row.done && new Date(row.dueAt).getTime() <= Date.now());
    if (due) setNotice(`Reminder: ${due.title}`);
    setMemories(savedMemories);
    setNotes(savedNotes);
    setHistory(past);
    setDevices(savedDevices);
    setVoiceNote(voice.piper ? "Piper is ready on this computer." : "Piper is not installed. This phone will speak replies. whisper.cpp is not installed, so speech-to-text waits for the local model.");
  }

  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 140);
    const activity = AppState.addEventListener("change", (next) => {
      setAppState(next === "active" ? "active" : next === "background" ? "background" : "inactive");
    });
    api.onSession((access, nextRefresh) => {
      void saveToken(access);
      void saveRefresh(nextRefresh);
    });
    void (async () => {
      const saved = await loadToken();
      const savedRefresh = await loadRefresh();
      if (!saved) return;
      api.setToken(saved);
      api.setRefreshToken(savedRefresh);
      try {
        await refresh(await api.me());
      } catch {
        api.setToken("");
        api.setRefreshToken("");
        await saveToken("");
        await saveRefresh("");
      }
    })();
    return () => {
      clearInterval(timer);
      activity.remove();
    };
  }, []);

  async function submitAuth() {
    try {
      const signedIn = creating ? await api.register(email.trim(), name.trim() || "Voice", password) : await api.login(email.trim(), password);
      await saveToken(api.token());
      await saveRefresh(api.refreshToken());
      setPassword("");
      await refresh(signedIn);
      setNotice("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Sign in failed.");
    }
  }

  async function signOut() {
    api.setToken("");
    api.setRefreshToken("");
    await saveToken("");
    await saveRefresh("");
    setUser(null);
    setMessages([]);
    setConnection("offline");
    setScreen("assistant");
  }

  async function setTheme(next: ThemeMode) {
    setThemeState(next);
    if (!user) return;
    try {
      await api.saveSettings({ theme: next });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The theme was not saved.");
    }
  }

  function stopPlayback() {
    stopRecord.current?.abort();
    stopCapture();
    stopSpeech();
    player.current?.pause?.();
  }

  async function speak(text: string) {
    const result = await api.speak(text);
    if (result.engine === "piper") {
      await playWav(result.audio);
      return;
    }
    setVoiceNote(result.detail);
    speakOnDevice(text);
  }

  async function ask(text: string) {
    const at = formatClock(new Date());
    setMessages((current) => appendMessage(current, "user", text, at));
    setState("processing");
    setNotice("");
    try {
      const result = await api.chat(text, conversationId.current);
      conversationId.current = result.conversationId;
      setConfirm(result.confirm || null);
      if (result.clientAction?.type === "open-url" && result.clientAction.url.startsWith("https://")) {
        await Linking.openURL(result.clientAction.url);
      }
      setMessages((current) => appendMessage(current, "assistant", result.text, at));
      setState("speaking");
      await speak(result.text);
      setState("idle");
      setHistory(await api.history());
      if (result.text.startsWith("Reminder")) setReminders(await api.reminders());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The assistant could not answer.");
      setState("error");
      setConnection("offline");
    }
  }

  async function onMic() {
    if (state === "listening" || state === "speaking" || state === "processing") {
      stopPlayback();
      try {
        await api.interrupt();
      } catch {
        // The phone still stops its own playback.
      }
      setState("interrupted");
      setNotice("Stopped.");
      setTimeout(() => {
        setState("idle");
        setNotice("");
      }, 600);
      return;
    }
    if (platform !== "web" && !nativeCapture()) {
      setState("error");
      setNotice("Speech capture runs in the Android or iOS build. You can still type.");
      return;
    }
    const allowed = permission === "granted" ? permission : await requestMicrophone();
    setPermission(allowed);
    if (user) {
      try {
        await api.setMic(allowed);
      } catch {
        // The recording indicator still follows this phone.
      }
    }
    const next = listeningDecision({
      platform,
      appState,
      listeningEnabled,
      permission: allowed,
      foregroundService,
      wakeModelInstalled: nativeCapture()?.wakeModelInstalled() ?? false,
    });
    if (!next.record) {
      setState("error");
      setNotice(next.reason);
      return;
    }
    setState("listening");
    setNotice("Microphone is recording.");
    const controller = new AbortController();
    stopRecord.current = controller;
    try {
      const audio = await recordSpeech(controller.signal, appState === "active");
      if (controller.signal.aborted) return;
      setState("processing");
      const heard = audio.uri ? await api.transcribeUri(audio.uri) : await api.transcribe(audio.bytes || new ArrayBuffer());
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
    if (!user) {
      setNotice("Sign in before sending a message.");
      return;
    }
    setDraft("");
    void ask(text);
  }

  async function addReminder() {
    const title = reminderTitle.trim();
    if (!title || !user) return;
    const dueAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await api.addReminder(title, dueAt);
    setReminderTitle("");
    setReminders(await api.reminders());
  }

  async function toggleReminder(row: ApiReminder) {
    await api.setReminderDone(row.id, !row.done);
    setReminders(await api.reminders());
  }

  async function openHistory(id: string) {
    setOpened(await api.conversation(id));
  }

  async function deleteHistory(id: string) {
    await api.deleteConversation(id);
    if (opened?.id === id) setOpened(null);
    setHistory(await api.history());
  }

  async function setBackground(enabled: boolean) {
    const reason = await setAndroidListening(enabled);
    setForegroundService(enabled && platform === "android" && Boolean(nativeCapture()));
    setNotice(reason);
  }

  function openFromShortcut() {
    setScreen("assistant");
    if (appState !== "active") {
      setNotice("The Shortcut opened Voice. The microphone starts only while the app is on screen.");
      return;
    }
    void onMic();
  }

  return {
    platform,
    screen,
    setScreen,
    theme,
    setTheme,
    messages,
    history,
    opened,
    openHistory,
    deleteHistory,
    reminders,
    memories,
    notes,
    memoryDraft,
    setMemoryDraft,
    noteDraft,
    setNoteDraft,
    language,
    confirm,
    addMemory: async () => {
      const note = memoryDraft.trim();
      if (!note) return;
      await api.addMemory(note);
      setMemoryDraft("");
      setMemories(await api.memories());
    },
    deleteMemory: async (id: string) => {
      await api.deleteMemory(id);
      setMemories(await api.memories());
    },
    editMemory: async (id: string, note: string) => {
      await api.updateMemory(id, note);
      setMemories(await api.memories());
    },
    addNote: async () => {
      const body = noteDraft.trim();
      if (!body) return;
      await api.addNote(body);
      setNoteDraft("");
      setNotes(await api.notes());
    },
    deleteNote: async (id: string) => {
      await api.deleteNote(id);
      setNotes(await api.notes());
    },
    setLanguage: async (next: "en" | "ur" | "hi") => {
      setLanguageState(next);
      await api.saveSettings({ language: next });
    },
    allowPending: () => ask("yes"),
    cancelPending: () => ask("no"),
    reminderTitle,
    setReminderTitle,
    addReminder,
    toggleReminder,
    devices,
    draft,
    onDraft: (value: string) => {
      setDraft(value);
      if (state === "error") {
        setState("idle");
        setNotice("");
      }
    },
    email,
    setEmail,
    password,
    setPassword,
    accountPassword,
    setAccountPassword,
    sharePrompts,
    setSharing: async (enabled: boolean) => {
      setSharePrompts(enabled);
      if (!user) return;
      await api.saveSettings({ sharePrompts: enabled });
    },
    clearHistory: async () => {
      await api.clearHistory();
      setHistory([]);
      setOpened(null);
      setMessages([]);
    },
    deleteAccount: async () => {
      if (accountPassword.length < 4) return;
      await api.deleteAccount(accountPassword);
      setAccountPassword("");
      await signOut();
    },
    name,
    setName,
    creating,
    setCreating,
    user,
    submitAuth,
    signOut,
    state,
    notice,
    tick,
    connection,
    mic: micStatusFor(state, permission === "denied" || !listeningEnabled),
    recording: state === "listening",
    listeningEnabled,
    setListeningEnabled,
    foregroundService,
    setBackground,
    decision,
    voiceNote,
    onMic,
    onSend,
    openFromShortcut,
  };
}
