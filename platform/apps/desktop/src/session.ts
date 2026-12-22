import { useEffect, useRef, useState } from "react";
import type { AssistantState, ChatMessage, ConnectionStatus, Screen, ThemeMode } from "@voice/shared-types";
import { appendMessage, formatClock, micStatusFor } from "@voice/shared-utils";

export interface ReminderRow {
  id: string;
  title: string;
  dueAt: string;
  done: boolean;
}

function normalizeHeard(text: string) {
  const heard = text
    .replace(/\bface\s+book\b/gi, "facebook")
    .replace(/\bwhat\s*s?\s*app\b/gi, "whatsapp")
    .replace(/\bchat\s+g\s*p\s*t\b/gi, "chatgpt")
    .replace(/\byou\s+tube\b/gi, "youtube")
    .replace(/\binsta\s+gram\b/gi, "instagram")
    .replace(/\bcall\s+to\s+/gi, "call ");
  return heard
    .replace(/^hey\s+nova\b[,.]?\s*/i, "")
    .replace(/^(open|launch|start)\s+face\b[.?!]*$/i, "open facebook")
    .trim();
}

function femaleVoice() {
  const voices = window.speechSynthesis.getVoices();
  return voices.find((voice) => /zira/i.test(voice.name))
    || voices.find((voice) => /female/i.test(voice.name) && /^en/i.test(voice.lang))
    || null;
}

function speakWindows(text: string) {
  if (!("speechSynthesis" in window)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    utterance.onend = () => resolve();
    utterance.onerror = () => resolve();
    const start = () => {
      const voice = femaleVoice();
      if (voice) utterance.voice = voice;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    };
    if (window.speechSynthesis.getVoices().length > 0) start();
    else {
      const timer = window.setTimeout(start, 400);
      window.speechSynthesis.onvoiceschanged = () => {
        window.clearTimeout(timer);
        window.speechSynthesis.onvoiceschanged = null;
        start();
      };
    }
  });
}

function mergeChunks(chunks: Float32Array[]): Float32Array {
  const merged = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function trimSilence(samples: Float32Array, rate: number): Float32Array {
  const frame = Math.max(1, Math.floor(rate * 0.02));
  if (samples.length < frame * 2) return samples;
  const rmsAt = (at: number) => {
    const end = Math.min(samples.length, at + frame);
    let energy = 0;
    for (let index = at; index < end; index += 1) energy += samples[index] * samples[index];
    return Math.sqrt(energy / (end - at));
  };
  let peak = 0;
  for (let index = 0; index < samples.length; index += frame) peak = Math.max(peak, rmsAt(index));
  const gate = Math.max(0.008, peak * 0.12);
  let start = 0;
  while (start + frame < samples.length && rmsAt(start) < gate) start += frame;
  let end = samples.length;
  while (end - frame > start && rmsAt(end - frame) < gate) end -= frame;
  const pad = Math.floor(rate * 0.16);
  start = Math.max(0, start - pad);
  end = Math.min(samples.length, end + pad);
  return samples.subarray(start, Math.max(start + 1, end));
}

async function toSpeechPcm(chunks: Float32Array[], fromRate: number): Promise<Int16Array> {
  const merged = mergeChunks(chunks);
  let mean = 0;
  for (let index = 0; index < merged.length; index += 1) mean += merged[index];
  mean /= merged.length || 1;
  for (let index = 0; index < merged.length; index += 1) merged[index] -= mean;
  const speech = trimSilence(merged, fromRate);
  let rendered = speech;
  if (fromRate !== 16000 && speech.length > 1) {
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil((speech.length * 16000) / fromRate)), 16000);
    const buffer = offline.createBuffer(1, speech.length, fromRate);
    buffer.copyToChannel(new Float32Array(speech), 0);
    const source = offline.createBufferSource();
    source.buffer = buffer;
    source.connect(offline.destination);
    source.start();
    rendered = (await offline.startRendering()).getChannelData(0);
  }
  let peak = 0;
  for (let index = 0; index < rendered.length; index += 1) peak = Math.max(peak, Math.abs(rendered[index]));
  const gain = peak > 0.01 ? Math.min(6, 0.89 / peak) : 1;
  const pcm = new Int16Array(rendered.length);
  for (let index = 0; index < rendered.length; index += 1) {
    const value = Math.max(-1, Math.min(1, rendered[index] * gain));
    pcm[index] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return pcm;
}

function wavBytes(pcm: Int16Array, rate: number): ArrayBuffer {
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

async function openMic(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 },
  });
}

async function recordWav(stop: AbortSignal): Promise<{ bytes: ArrayBuffer; heard: boolean }> {
  const stream = await openMic();
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: 16000 });
  } catch {
    context = new AudioContext();
  }
  if (context.state === "suspended") await context.resume();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(2048, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  const chunks: Float32Array[] = [];
  let heard = false;
  let silenceMs = 0;
  let elapsedMs = 0;
  let warmMs = 0;
  let quietMin = 1;
  let noise = 0.006;
  let floorReady = false;
  let finished = false;
  const done = new Promise<void>((resolve) => {
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    stop.addEventListener("abort", finish);
    window.setTimeout(finish, 14000);
    processor.onaudioprocess = (event) => {
      if (finished) return;
      const data = event.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(data));
      let energy = 0;
      for (let index = 0; index < data.length; index += 1) energy += data[index] * data[index];
      const rms = Math.sqrt(energy / data.length);
      const frameMs = (data.length / context.sampleRate) * 1000;
      elapsedMs += frameMs;
      warmMs += frameMs;
      if (warmMs < 360) {
        if (warmMs > 120) quietMin = Math.min(quietMin, rms);
        return;
      }
      if (!floorReady) {
        noise = Math.min(0.012, Math.max(0.002, quietMin < 1 ? quietMin : rms));
        floorReady = true;
      }
      if (rms < noise) noise = Math.max(0.002, noise * 0.85 + rms * 0.15);
      const gate = Math.max(0.016, noise * 2.4);
      if (rms > gate) {
        heard = true;
        silenceMs = 0;
      } else if (heard) {
        silenceMs += frameMs;
      } else {
        noise = Math.min(0.012, noise * 0.98 + rms * 0.02);
      }
      if ((heard && silenceMs > 320) || elapsedMs > 8000 || (!heard && elapsedMs > 2200)) finish();
    };
  });
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  await done;
  processor.disconnect();
  source.disconnect();
  mute.disconnect();
  stream.getTracks().forEach((track) => track.stop());
  const rate = context.sampleRate;
  await context.close();
  return { bytes: wavBytes(await toSpeechPcm(chunks, rate), 16000), heard };
}

function wakeWords(text: string) {
  return text.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
}

function isHeyNova(text: string) {
  const raw = wakeWords(text);
  return raw === "hey nova" || raw.startsWith("hey nova ");
}

function loudestWakeSlice(bytes: ArrayBuffer, seconds: number) {
  const pcm = new Int16Array(bytes.slice(44));
  const window = Math.min(pcm.length, Math.floor(16000 * seconds));
  if (pcm.length <= window) return bytes;
  let bestAt = 0;
  let best = -1;
  for (let at = 0; at + window <= pcm.length; at += 1600) {
    let energy = 0;
    for (let index = at; index < at + window; index += 160) energy += pcm[index] * pcm[index];
    if (energy > best) {
      best = energy;
      bestAt = at;
    }
  }
  return wavBytes(pcm.slice(bestAt, bestAt + window), 16000);
}

async function listenForWake(stop: AbortSignal, onClip: (bytes: ArrayBuffer) => Promise<boolean>): Promise<void> {
  const stream = await openMic();
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: 16000 });
  } catch {
    context = new AudioContext();
  }
  if (context.state === "suspended") await context.resume();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(2048, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  const rate = context.sampleRate;
  const preroll = Math.max(1, Math.floor(rate * 0.9));
  const ring: number[] = [];
  const queue: Float32Array[][] = [];
  let speaking = false;
  let voicedMs = 0;
  let quietMs = 0;
  let speechMs = 0;
  let noise = 0.006;
  let warmMs = 0;
  let quietMin = 1;
  let floorReady = false;
  let pending: Float32Array[] = [];
  let wakeWait: (() => void) | null = null;
  const ping = () => {
    const resume = wakeWait;
    wakeWait = null;
    resume?.();
  };
  processor.onaudioprocess = (event) => {
    if (stop.aborted) return;
    const data = new Float32Array(event.inputBuffer.getChannelData(0));
    const frameMs = (data.length / rate) * 1000;
    warmMs += frameMs;
    let energy = 0;
    let crossings = 0;
    for (let index = 0; index < data.length; index += 1) {
      energy += data[index] * data[index];
      if (index > 0 && ((data[index - 1] < 0 && data[index] >= 0) || (data[index - 1] >= 0 && data[index] < 0))) crossings += 1;
    }
    const rms = Math.sqrt(energy / data.length);
    if (warmMs < 450) {
      if (warmMs > 180) quietMin = Math.min(quietMin, rms);
      return;
    }
    if (!floorReady) {
      noise = Math.min(0.012, Math.max(0.002, quietMin < 1 ? quietMin : rms));
      floorReady = true;
    }
    if (rms < noise) noise = Math.max(0.002, noise * 0.85 + rms * 0.15);
    const gate = Math.max(0.016, noise * 2.2);
    const voice = rms > gate && crossings >= 10;
    if (!speaking) {
      for (let index = 0; index < data.length; index += 1) ring.push(data[index]);
      if (ring.length > preroll) ring.splice(0, ring.length - preroll);
      if (voice) {
        voicedMs += frameMs;
        if (voicedMs >= 140) {
          speaking = true;
          speechMs = voicedMs;
          quietMs = 0;
          pending = [Float32Array.from(ring)];
        }
      } else {
        voicedMs = 0;
        noise = Math.min(0.012, noise * 0.98 + rms * 0.02);
      }
      return;
    }
    pending.push(data);
    speechMs += frameMs;
    if (voice) quietMs = 0;
    else quietMs += frameMs;
    if (quietMs < 380 && speechMs < 3200) return;
    speaking = false;
    voicedMs = 0;
    const clip = pending;
    pending = [];
    ring.length = 0;
    if (speechMs >= 420 && queue.length < 3) queue.push(clip);
    speechMs = 0;
    quietMs = 0;
    ping();
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  const resumeAudio = window.setInterval(() => {
    if (context.state === "suspended") void context.resume();
  }, 1500);
  const onAbort = () => ping();
  stop.addEventListener("abort", onAbort);
  try {
    while (!stop.aborted) {
      if (queue.length === 0) {
        await new Promise<void>((resolve) => {
          wakeWait = resolve;
          window.setTimeout(resolve, 400);
        });
        continue;
      }
      const clip = queue.shift();
      if (!clip) continue;
      const bytes = wavBytes(await toSpeechPcm(clip, rate), 16000);
      if (stop.aborted) break;
      if (await onClip(bytes)) break;
    }
  } finally {
    window.clearInterval(resumeAudio);
    stop.removeEventListener("abort", onAbort);
    processor.onaudioprocess = null;
    processor.disconnect();
    source.disconnect();
    mute.disconnect();
    stream.getTracks().forEach((track) => track.stop());
    await context.close();
  }
}

async function captureWhileSpeaking(onBarge: () => void, stop: AbortSignal): Promise<{ bytes: ArrayBuffer; heard: boolean; barge: boolean }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  });
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: 16000 });
  } catch {
    context = new AudioContext();
  }
  if (context.state === "suspended") await context.resume();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(2048, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  const chunks: Float32Array[] = [];
  let heard = false;
  let barge = false;
  let silenceMs = 0;
  let elapsedMs = 0;
  let loudMs = 0;
  let echo = 0;
  let finished = false;
  const done = new Promise<void>((resolve) => {
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    stop.addEventListener("abort", () => {
      if (!barge) finish();
    });
    window.setTimeout(finish, 14000);
    processor.onaudioprocess = (event) => {
      if (finished) return;
      const data = event.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(data));
      let energy = 0;
      for (let index = 0; index < data.length; index += 1) energy += data[index] * data[index];
      const rms = Math.sqrt(energy / data.length);
      const frameMs = (data.length / context.sampleRate) * 1000;
      elapsedMs += frameMs;
      if (elapsedMs < 400) echo = Math.max(echo, rms);
      const threshold = Math.max(0.03, echo * 2.4);
      if (!barge && elapsedMs >= 400 && rms > threshold) {
        loudMs += frameMs;
        if (loudMs >= 280) {
          barge = true;
          heard = true;
          onBarge();
        }
      } else if (!barge) {
        loudMs = 0;
      }
      if (barge) {
        if (rms > 0.012) {
          heard = true;
          silenceMs = 0;
        } else if (heard) {
          silenceMs += frameMs;
        }
        if ((heard && silenceMs > 320) || elapsedMs > 10000) finish();
      }
    };
  });
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  await done;
  processor.disconnect();
  source.disconnect();
  mute.disconnect();
  stream.getTracks().forEach((track) => track.stop());
  const rate = context.sampleRate;
  await context.close();
  return { bytes: wavBytes(await toSpeechPcm(chunks, rate), 16000), heard, barge };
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
  const [language, setLanguageState] = useState<"auto" | "en" | "ur" | "hi">("auto");
  const [sharePrompts, setSharePrompts] = useState(false);
  const [accountPassword, setAccountPassword] = useState("");
  const [confirm, setConfirm] = useState<{ id: string; label: string } | null>(null);
  const [historyQuery, setHistoryQuery] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const stopRecord = useRef<AbortController | null>(null);
  const micRef = useRef<() => Promise<void>>(async () => undefined);
  const askRef = useRef<(text: string) => Promise<void>>(async () => undefined);
  const captureRef = useRef<() => Promise<void>>(async () => undefined);
  const listenRef = useRef(true);
  const busyRef = useRef(false);
  const wakeAbort = useRef<AbortController | null>(null);
  const [profile, setProfile] = useState<{ id: string; name: string; email: string } | null>(null);

  const problemRef = useRef("");

  function showProblem(message: string) {
    problemRef.current = message;
    setNotice(message);
  }

  async function refresh() {
    try {
      await loadState();
    } catch (error) {
      setConnection("offline");
      showProblem(error instanceof Error && error.message ? error.message : "The local backend could not be reached.");
    }
  }

  async function loadState() {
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
    if (!status.connected) {
      showProblem(status.problem || "The local backend is offline.");
      return;
    }
    if (problemRef.current) {
      const cleared = problemRef.current;
      problemRef.current = "";
      setNotice((current) => (current === cleared ? "" : current));
    }
    if (window.desktop.settings) {
      const saved = await window.desktop.settings();
      if (saved.language === "auto" || saved.language === "en" || saved.language === "ur" || saved.language === "hi") setLanguageState(saved.language);
    }
    setVoiceNote(status.voice.piper ? "Piper is ready." : "Speaking with the female Windows voice.");
    const saved = await window.desktop.reminders();
    setReminders(saved.rows);
    const due = saved.rows.find((row) => !row.done && new Date(row.dueAt).getTime() <= Date.now());
    if (due) setNotice(`Reminder: ${due.title}`);
    setMemories(await window.desktop.memories());
    setNotes(await window.desktop.notes());
    const past = await window.desktop.history();
    const latest = past[0];
    const desktop = window.desktop;
    const threads = (await Promise.all(past.slice(0, 6).map((item) => desktop.conversation(item.id)))).filter((item) => item && item.messages);
    const source = threads.length
      ? threads.flatMap((item) => item!.messages).sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || ""))).slice(-24)
      : past.flatMap((item) => item.messages);
    const lines = source.slice(-24).map((message, index) => ({
      id: `${latest?.id || "chat"}-${index}`,
      role: message.role === "assistant" ? "assistant" as const : "user" as const,
      text: message.text,
      at: message.createdAt ? formatClock(new Date(message.createdAt)) : "",
    }));
    if (lines.length) setMessages(lines);
  }

  useEffect(() => {
    void refresh();
    const stop = window.desktop?.onWake(() => {
      void window.desktop?.wakeAck?.();
      void micRef.current();
    });
    let closed = false;
    const listen = async () => {
      while (!closed) {
        if (!window.desktop?.hearWake || !listenRef.current || busyRef.current) {
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          continue;
        }
        const controller = new AbortController();
        wakeAbort.current = controller;
        let woke = "";
        try {
          await listenForWake(controller.signal, async (bytes) => {
            if (closed || controller.signal.aborted || busyRef.current || !window.desktop?.hearWake) return false;
            const heard = await window.desktop.hearWake(bytes);
            let raw = wakeWords(heard.text);
            if (!isHeyNova(raw) && bytes.byteLength > 44 + 16000 * 2 * 1.5) {
              const slice = await window.desktop.hearWake(loudestWakeSlice(bytes, 1.7));
              const sliced = wakeWords(slice.text);
              if (isHeyNova(sliced)) raw = sliced;
            }
            if (!isHeyNova(raw)) return false;
            woke = raw;
            return true;
          });
          if (!woke || closed || controller.signal.aborted || busyRef.current) continue;
          busyRef.current = true;
          await window.desktop.wakeHit?.();
          const rest = woke.replace(/^hey nova\s*/, "").trim();
          if (rest) await askRef.current(rest);
          else await captureRef.current();
        } catch {
          await new Promise((resolve) => window.setTimeout(resolve, 700));
        } finally {
          if (wakeAbort.current === controller) wakeAbort.current = null;
          if (woke) {
            busyRef.current = false;
            await window.desktop?.releaseWake?.();
          }
        }
      }
    };
    void listen();
    return () => {
      closed = true;
      wakeAbort.current?.abort();
      stop?.();
    };
  }, []);

  async function speak(text: string): Promise<string | null> {
    await window.desktop?.holdWake?.();
    const stop = new AbortController();
    let barged = false;
    const listening = captureWhileSpeaking(() => {
      barged = true;
      stopPlayback();
    }, stop.signal).catch(() => ({ bytes: new ArrayBuffer(0), heard: false, barge: false }));
    try {
      try {
        if (window.desktop?.speak) {
          const result = await window.desktop.speak(text);
          if (result.audio) {
            const player = new Audio(`data:audio/wav;base64,${result.audio}`);
            audio.current = player;
            await player.play();
            await new Promise<void>((resolve) => {
              player.onended = () => resolve();
              player.onerror = () => resolve();
              const timer = window.setInterval(() => {
                if (barged || player.ended) {
                  window.clearInterval(timer);
                  resolve();
                }
              }, 80);
            });
            if (!barged) stop.abort();
            const clip = await listening;
            if (!clip.barge || !clip.heard || !window.desktop?.hear) return null;
            const heard = await window.desktop.hear(clip.bytes);
            return normalizeHeard(heard.text) || null;
          }
          if (result.detail) setVoiceNote(result.detail);
        }
      } catch {
        // The female Windows voice speaks when the wav reply is missing.
      }
      await speakWindows(text);
      if (!barged) stop.abort();
      const clip = await listening;
      if (!clip.barge || !clip.heard || !window.desktop?.hear) return null;
      const heard = await window.desktop.hear(clip.bytes);
      return normalizeHeard(heard.text) || null;
    } finally {
      if (!barged) stop.abort();
      await window.desktop?.releaseWake?.();
    }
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
      const cutIn = await speak(result.say);
      if (cutIn) {
        await ask(cutIn);
        return;
      }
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
    busyRef.current = true;
    wakeAbort.current?.abort();
    await window.desktop?.holdWake?.();
    try {
      await captureCommand();
    } finally {
      busyRef.current = false;
      await window.desktop?.releaseWake?.();
    }
  }

  async function captureCommand() {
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
    window.speechSynthesis?.cancel();
    setState("listening");
    setNotice("Listening. Speak, then pause.");
    const controller = new AbortController();
    stopRecord.current = controller;
    try {
      if (!window.desktop?.hear) throw new Error("Speech recognition runs in the desktop app.");
      const clip = await recordWav(controller.signal);
      if (controller.signal.aborted) return;
      if (!clip.heard) throw new Error("The microphone stayed silent. In Windows sound settings, choose the microphone you are using, then try again.");
      setNotice("Working out the words.");
      const heard = await window.desktop.hear(clip.bytes);
      if (controller.signal.aborted) return;
      const command = normalizeHeard(heard.text);
      if (!command) throw new Error("Say the command after Hey Nova.");
      await ask(command);
    } catch (error) {
      if (controller.signal.aborted) return;
      const blocked = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "NotFoundError");
      setNotice(blocked ? "Windows blocked the microphone. Settings, Privacy, Microphone, then allow desktop apps." : error instanceof Error ? error.message : "The microphone could not be used.");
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
  askRef.current = ask;
  captureRef.current = captureCommand;
  listenRef.current = listeningEnabled;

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
      try {
        await window.desktop.deleteAccount(accountPassword);
      } catch (error) {
        setNotice(error instanceof Error && error.message ? error.message : "The account could not be deleted.");
        return;
      }
      setAccountPassword("");
      setProfile(null);
      setMessages([]);
      setConnection("offline");
      setNotice("Account deleted.");
      // The window signs in to the local sample account again; if that fails, refresh shows why.
      await refresh();
    },
    setLanguage: async (next: "auto" | "en" | "ur" | "hi") => {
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
