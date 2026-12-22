import { useEffect, useRef, useState } from "react";
import { AppState, Linking, Platform } from "react-native";
import type { AssistantState, ChatMessage, ConnectionStatus, Screen, ThemeMode } from "@voice/shared-types";
import { appendMessage, formatClock, micStatusFor } from "@voice/shared-utils";
import { createApi, isAuthError, isOfflineError, type ApiDevice, type ApiHistoryItem, type ApiReminder, type ApiUser } from "./api";
import { discardRecording, NO_WAKE_MODEL, playWav, recordSpeech, requestMicrophone, setAndroidListening, speakOnDevice, stopCapture, stopSpeech, wakeModelInstalled } from "./capture";
import { listeningDecision, type AppActivity, type MicPermission, type PhonePlatform } from "./platform";
import { loadRefresh, loadToken, saveRefresh, saveToken } from "./storage";
import { nativeCapture } from "voice-capture";

const api = createApi(process.env.EXPO_PUBLIC_API_URL || "http://127.0.0.1:3040", __DEV__ ? "development" : "production");

const OFFLINE_NOTICE = "The local backend is not reachable. You are still signed in. Voice reconnects when you open it again.";
const SESSION_ENDED = "Your session ended. Sign in again.";

function phonePlatform(): PhonePlatform {
  if (Platform.OS === "android" || Platform.OS === "ios") return Platform.OS;
  return "web";
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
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
  const conversationId = useRef<string | undefined>(undefined);
  const stopRecord = useRef<AbortController | null>(null);
  const player = useRef<{ pause?: () => void } | null>(null);
  const userRef = useRef<ApiUser | null>(null);
  const restoring = useRef(false);
  userRef.current = user;
  const wakeModel = wakeModelInstalled();

  const decision = listeningDecision({
    platform,
    appState,
    listeningEnabled,
    permission,
    foregroundService,
    wakeModelInstalled: wakeModel,
  });

  /** Forgets the session on this phone. Used for sign out and when the backend refuses the tokens. */
  async function clearSession() {
    api.setToken("");
    api.setRefreshToken("");
    await saveToken("");
    await saveRefresh("");
    setUser(null);
    setMessages([]);
    setConnection("offline");
    setScreen("assistant");
  }

  /**
   * Shows an error from any backend call. Only a refused session (401 after a failed refresh) signs out;
   * an unreachable backend keeps the tokens and shows offline.
   */
  async function report(error: unknown, fallback: string) {
    if (isAuthError(error) && userRef.current) {
      await clearSession();
      setNotice(SESSION_ENDED);
      return;
    }
    if (isOfflineError(error)) {
      setConnection("offline");
      setNotice(OFFLINE_NOTICE);
      return;
    }
    setNotice(messageOf(error, fallback));
  }

  /** Wraps a button handler so a failure shows a notice instead of an unhandled promise rejection. */
  function guard<A extends unknown[]>(run: (...args: A) => Promise<unknown>, fallback: string) {
    return async (...args: A) => {
      try {
        await run(...args);
      } catch (error) {
        await report(error, fallback);
      }
    };
  }

  async function refresh(signedIn: ApiUser) {
    setUser(signedIn);
    setConnection("connected");
    try {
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
    } catch (error) {
      // The account is valid; one of the loads failed. Keep the tokens unless the session itself was refused.
      await report(error, "Some of your data could not be loaded.");
    }
  }

  /** Signs back in from the saved tokens. Network errors keep the tokens so the next try can succeed. */
  async function restore() {
    if (restoring.current || userRef.current) return;
    restoring.current = true;
    try {
      const saved = await loadToken();
      const savedRefresh = await loadRefresh();
      if (!saved && !savedRefresh) return;
      api.setToken(saved);
      api.setRefreshToken(savedRefresh);
      try {
        await refresh(await api.me());
      } catch (error) {
        if (isAuthError(error)) {
          await clearSession();
          setNotice(SESSION_ENDED);
        } else {
          setConnection("offline");
          setNotice(isOfflineError(error) ? OFFLINE_NOTICE : messageOf(error, "Voice could not sign you back in. It will try again."));
        }
      }
    } finally {
      restoring.current = false;
    }
  }

  useEffect(() => {
    const activity = AppState.addEventListener("change", (next) => {
      setAppState(next === "active" ? "active" : next === "background" ? "background" : "inactive");
      if (next === "active" && !userRef.current) void restore();
    });
    api.onSession((access, nextRefresh) => {
      void saveToken(access).catch(() => undefined);
      void saveRefresh(nextRefresh).catch(() => undefined);
    });
    void restore();
    return () => {
      activity.remove();
    };
  }, []);

  async function submitAuth() {
    try {
      const signedIn = creating ? await api.register(email.trim(), name.trim() || "Voice", password) : await api.login(email.trim(), password);
      await saveToken(api.token());
      await saveRefresh(api.refreshToken());
      setPassword("");
      setNotice("");
      await refresh(signedIn);
    } catch (error) {
      setNotice(isOfflineError(error) ? "The local backend is not reachable." : messageOf(error, "Sign in failed."));
    }
  }

  async function signOut() {
    await clearSession();
  }

  async function setTheme(next: ThemeMode) {
    setThemeState(next);
    if (!user) return;
    try {
      await api.saveSettings({ theme: next });
    } catch (error) {
      await report(error, "The theme was not saved.");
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
      setConnection("connected");
      conversationId.current = result.conversationId;
      setConfirm(result.confirm || null);
      if (result.clientAction?.type === "open-url" && result.clientAction.url.startsWith("https://")) {
        await Linking.openURL(result.clientAction.url);
      }
      setMessages((current) => appendMessage(current, "assistant", result.text, at));
      setState("speaking");
      try {
        await speak(result.text);
      } catch {
        // Piper failed: the phone still says the reply.
        speakOnDevice(result.text);
      }
      setState("idle");
      setHistory(await api.history());
      if (result.text.startsWith("Reminder")) setReminders(await api.reminders());
    } catch (error) {
      setState("error");
      await report(error, "The assistant could not answer.");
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
    let allowed: MicPermission;
    try {
      allowed = permission === "granted" ? permission : await requestMicrophone();
    } catch {
      allowed = "denied";
    }
    setPermission(allowed);
    if (user) {
      try {
        await api.setMic(allowed === "granted" ? "granted" : "denied");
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
      wakeModelInstalled: wakeModel,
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
    let recordedUri: string | undefined;
    try {
      const audio = await recordSpeech(controller.signal, appState === "active");
      recordedUri = audio.uri;
      if (controller.signal.aborted) return;
      setState("processing");
      const heard = audio.uri ? await api.transcribeUri(audio.uri) : await api.transcribe(audio.bytes || new ArrayBuffer(0));
      if (!heard.text) throw new Error("No speech was heard.");
      await ask(heard.text);
    } catch (error) {
      if (controller.signal.aborted) return;
      setState("error");
      await report(error, "The microphone could not be used.");
    } finally {
      // Each recording is its own file; remove it once it has been uploaded (or failed).
      discardRecording(recordedUri);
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
    if (enabled && !wakeModel) {
      setForegroundService(false);
      setNotice(NO_WAKE_MODEL);
      return;
    }
    const result = await setAndroidListening(enabled);
    setForegroundService(result.started);
    setNotice(result.message);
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
    openHistory: guard(openHistory, "That conversation could not be opened."),
    deleteHistory: guard(deleteHistory, "That conversation could not be deleted."),
    reminders,
    memories,
    notes,
    memoryDraft,
    setMemoryDraft,
    noteDraft,
    setNoteDraft,
    language,
    confirm,
    addMemory: guard(async () => {
      const note = memoryDraft.trim();
      if (!note) return;
      await api.addMemory(note);
      setMemoryDraft("");
      setMemories(await api.memories());
    }, "The memory was not saved."),
    deleteMemory: guard(async (id: string) => {
      await api.deleteMemory(id);
      setMemories(await api.memories());
    }, "The memory was not deleted."),
    editMemory: guard(async (id: string, note: string) => {
      await api.updateMemory(id, note);
      setMemories(await api.memories());
    }, "The memory was not changed."),
    addNote: guard(async () => {
      const body = noteDraft.trim();
      if (!body) return;
      await api.addNote(body);
      setNoteDraft("");
      setNotes(await api.notes());
    }, "The note was not saved."),
    deleteNote: guard(async (id: string) => {
      await api.deleteNote(id);
      setNotes(await api.notes());
    }, "The note was not deleted."),
    setLanguage: guard(async (next: "en" | "ur" | "hi") => {
      setLanguageState(next);
      await api.saveSettings({ language: next });
    }, "The language was not saved."),
    allowPending: () => ask("yes"),
    cancelPending: () => ask("no"),
    reminderTitle,
    setReminderTitle,
    addReminder: guard(addReminder, "The reminder was not saved."),
    toggleReminder: guard(toggleReminder, "The reminder was not changed."),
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
    setSharing: guard(async (enabled: boolean) => {
      setSharePrompts(enabled);
      if (!user) return;
      await api.saveSettings({ sharePrompts: enabled });
    }, "The sharing setting was not saved."),
    clearHistory: guard(async () => {
      await api.clearHistory();
      setHistory([]);
      setOpened(null);
      setMessages([]);
    }, "History was not cleared."),
    deleteAccount: guard(async () => {
      if (accountPassword.length < 4) {
        setNotice("Enter your password to delete the account.");
        return;
      }
      await api.deleteAccount(accountPassword);
      setAccountPassword("");
      await signOut();
    }, "The account was not deleted."),
    name,
    setName,
    creating,
    setCreating,
    user,
    submitAuth,
    signOut: guard(signOut, "Sign out failed."),
    state,
    notice,
    connection,
    mic: micStatusFor(state, permission === "denied" || !listeningEnabled),
    recording: state === "listening",
    listeningEnabled,
    setListeningEnabled,
    foregroundService,
    wakeModelInstalled: wakeModel,
    setBackground: guard(setBackground, "Background listening could not be changed."),
    decision,
    voiceNote,
    onMic: guard(onMic, "The microphone could not be used."),
    onSend,
    openFromShortcut,
  };
}
