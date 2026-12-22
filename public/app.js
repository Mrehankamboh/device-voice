const stage = document.querySelector(".stage");
const talk = document.getElementById("talk");
const state = document.getElementById("state");
const transcript = document.getElementById("transcript");
const composer = document.getElementById("composer");
const text = document.getElementById("text");
const stop = document.getElementById("stop");
const pair = document.getElementById("pair");
const pairOut = document.getElementById("pair-out");
const forget = document.getElementById("forget");

const langEn = document.getElementById("lang-en");
const langUr = document.getElementById("lang-ur");
const SpeechApi = window.SpeechRecognition || window.webkitSpeechRecognition;

let chatAbort = null;
let recorder = null;
let heardSpeech = false;
let silenceMs = 0;
let silenceTimer = 0;
let recognition = null;
let heard = "";
let sendWhenDone = false;
let keepListening = false;
let urduHear = "hi-IN";

function setState(next, label) {
  stage.dataset.state = next;
  state.textContent = label;
}

function addLine(role, content) {
  const item = document.createElement("li");
  item.className = role;
  item.textContent = content;
  transcript.appendChild(item);
  transcript.scrollTop = transcript.scrollHeight;
  return item;
}

function silenceDecision(listening, quietMs, spoken) {
  if (!listening) return { listening: false, send: null };
  if (quietMs < 20000) return { listening: true, send: null };
  const value = spoken.trim();
  if (!value) return { listening: false, send: null };
  return { listening: false, send: value };
}

const JSON_POST = { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" };

async function stopSpeaking() {
  window.speechSynthesis?.cancel();
  chatAbort?.abort();
  try {
    await fetch("/api/stop", JSON_POST);
  } catch {
    /* the server may be restarting; nothing to stop */
  }
}

// After a server restart the old session cookie is refused. Reload once to get a new one.
function sessionLost(response) {
  if (response.status !== 401) return false;
  if (sessionStorage.getItem("voice-reloaded") === "1") return false;
  sessionStorage.setItem("voice-reloaded", "1");
  setState("idle", "Reconnecting…");
  window.setTimeout(() => window.location.reload(), 600);
  return true;
}

function replyLang(text) {
  return /[\u0600-\u06FF]/.test(text) || speechLang() === "ur-PK" ? "ur-PK" : "en-US";
}

function speakHere(text) {
  if (!text || !window.speechSynthesis) return;
  const utter = new SpeechSynthesisUtterance(text);
  const lang = replyLang(text);
  utter.lang = lang;
  const voices = window.speechSynthesis.getVoices();
  const voice = voices.find((item) => item.lang.toLowerCase().startsWith(lang.slice(0, 2)));
  if (voice) utter.voice = voice;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utter);
}

window.speechSynthesis?.getVoices();

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  const value = text.value.trim();
  if (!value) return;
  text.value = "";
  void ask(value);
});

stop.addEventListener("click", () => {
  void stopSpeaking();
  setState("idle", "Hold to talk");
});

function speechLang() {
  return localStorage.getItem("voice-lang") || "en-IN";
}

function showLang() {
  const lang = speechLang();
  langEn.classList.toggle("on", lang === "en-IN");
  langUr.classList.toggle("on", lang === "ur-PK");
}

function idleLabel() {
  return speechLang() === "ur-PK" ? "بولنے کے لیے دبائے رکھیں" : "Hold to talk";
}

function pickLang(lang) {
  localStorage.setItem("voice-lang", lang);
  showLang();
  if (stage.dataset.state === "idle") state.textContent = idleLabel();
}

langEn.addEventListener("click", () => pickLang("en-IN"));
langUr.addEventListener("click", () => pickLang("ur-PK"));
showLang();

// Use the recognizer's top result. Picking a lower alternative because it contains a command word
// turned ordinary speech into calls and app launches.
function bestAlternative(result) {
  return result[0]?.transcript || "";
}

talk.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  void beginTalk();
});

talk.addEventListener("pointerup", () => void endTalk(true));
talk.addEventListener("pointerleave", () => {
  if (stage.dataset.state === "listening") void endTalk(true);
});

pair.addEventListener("click", async () => {
  pairOut.textContent = "Starting pairing…";
  try {
    const response = await fetch("/api/pair/start", JSON_POST);
    if (sessionLost(response)) return;
    const body = await response.json();
    if (!response.ok) {
      pairOut.textContent = "Pairing didn't start.";
      return;
    }
    pairOut.textContent = `Code ${body.code}\n${body.host}:${body.port}\n${body.fingerprint}`;
  } catch {
    pairOut.textContent = "Pairing didn't start.";
  }
});

forget.addEventListener("click", async () => {
  try {
    const response = await fetch("/api/pair/revoke", JSON_POST);
    if (sessionLost(response)) return;
    pairOut.textContent = response.ok ? "Paired phones were forgotten." : "Couldn't forget paired phones.";
  } catch {
    pairOut.textContent = "Couldn't forget paired phones.";
  }
});

async function beginTalk() {
  keepListening = true;
  await stopSpeaking();
  if (!keepListening) return;
  if (SpeechApi) {
    beginWebTalk();
    return;
  }
  heardSpeech = false;
  silenceMs = 0;
  setState("listening", "Listening");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
  if (!stream) {
    setState("idle", "Microphone isn't available. Type instead.");
    return;
  }
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const chunks = [];
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  processor.onaudioprocess = (event) => {
    const data = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(data));
    let sum = 0;
    for (const sample of data) sum += sample * sample;
    const rms = Math.sqrt(sum / data.length);
    if (rms > 0.02) {
      heardSpeech = true;
      silenceMs = 0;
    } else {
      silenceMs += (data.length / context.sampleRate) * 1000;
    }
    const decision = silenceDecision(true, silenceMs, heardSpeech ? "speech" : "");
    if (!decision.listening) void endTalk(decision.send !== null);
  };
  recorder = { stream, context, processor, chunks, rate: context.sampleRate };
  silenceTimer = window.setTimeout(() => {
    const decision = silenceDecision(true, 20000, heardSpeech ? "speech" : "");
    if (!decision.listening) void endTalk(decision.send !== null);
  }, 20000);
}

function toUrdu(text) {
  if (!/[\u0900-\u097F]/.test(text)) return text;
  const cons = { क:"ک",ख:"کھ",ग:"گ",घ:"گھ",ङ:"ن",च:"چ",छ:"چھ",ज:"ج",झ:"جھ",ञ:"ن",ट:"ٹ",ठ:"ٹھ",ड:"ڈ",ढ:"ڈھ",ण:"ن",त:"ت",थ:"تھ",द:"د",ध:"دھ",न:"ن",प:"پ",फ:"ف",ब:"ب",भ:"بھ",म:"م",य:"ی",र:"ر",ल:"ل",व:"و",श:"ش",ष:"ش",स:"س",ह:"ہ","क़":"ق","ख़":"خ","ग़":"غ","ज़":"ز","फ़":"ف","ड़":"ڑ","ढ़":"ڑھ" };
  const indep = { अ:"ا",आ:"آ",इ:"ا",ई:"ای",उ:"ا",ऊ:"او",ए:"اے",ऐ:"اے",ओ:"او",औ:"او",ऋ:"ر" };
  const matra = { "ा":"ا","ि":"","ी":"ی","ु":"","ू":"و","े":"ے","ै":"ے","ो":"و","ौ":"و","ॉ":"ا","ृ":"" };
  let out = "";
  for (const ch of text) {
    if (ch === "्" || ch === "़") continue;
    if (ch === "ं" || ch === "ँ") { out += "ن"; continue; }
    if (ch === "ई" && out.endsWith("و")) { out += "ی"; continue; }
    if (Object.prototype.hasOwnProperty.call(matra, ch)) { out += matra[ch]; continue; }
    if (indep[ch]) { out += indep[ch]; continue; }
    if (cons[ch]) { out += cons[ch]; continue; }
    out += ch;
  }
  return out;
}

function beginWebTalk() {
  heard = "";
  sendWhenDone = false;
  openRecognizer();
}

function openRecognizer() {
  window.clearTimeout(silenceTimer);
  const urdu = speechLang() === "ur-PK";
  const rec = new SpeechApi();
  rec.lang = urdu ? urduHear : "en-IN";
  rec.interimResults = true;
  rec.continuous = true;
  rec.maxAlternatives = 1;
  let failed = "";
  rec.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const line = bestAlternative(event.results[i]);
      if (event.results[i].isFinal) heard += `${line} `;
      else interim += line;
    }
    const shown = toUrdu(`${heard}${interim}`.trim());
    if (shown) state.textContent = shown;
  };
  rec.onerror = (event) => {
    if (event.error === "not-allowed") {
      failed = "mic";
      setState("idle", "Microphone isn't available. Type instead.");
      return;
    }
    if (event.error === "no-speech") {
      failed = "quiet";
      return;
    }
    if (event.error === "aborted") return;
    if (urdu && urduHear === "hi-IN" && (event.error === "network" || event.error === "language-not-supported" || event.error === "service-not-allowed")) {
      urduHear = "en-IN";
      failed = "switch";
      return;
    }
    failed = event.error;
  };
  rec.onend = () => {
    if (recognition !== rec) return;
    recognition = null;
    const value = toUrdu(heard.trim());
    if (failed === "switch" && (keepListening || sendWhenDone)) {
      openRecognizer();
      return;
    }
    if (sendWhenDone && value) {
      void ask(value);
      return;
    }
    if (keepListening && (failed === "quiet" || !failed)) {
      openRecognizer();
      return;
    }
    if (failed === "network" && navigator.onLine === false) {
      setState("idle", "Voice needs internet. Type instead.");
      return;
    }
    if (failed && failed !== "quiet" && !value) {
      setState("idle", urdu ? "دوبارہ دبائے رکھ کر بولیں" : "Voice didn't catch that. Hold and speak again.");
      return;
    }
    if (stage.dataset.state === "listening") setState("idle", idleLabel());
  };
  recognition = rec;
  setState("listening", urdu ? "سن رہے ہیں" : "Listening");
  try {
    rec.start();
  } catch {
    recognition = null;
    setState("idle", "Voice recognition isn't available. Type instead.");
    return;
  }
  if (!keepListening) {
    sendWhenDone = true;
    try { rec.stop(); } catch { /* already stopped */ }
  }
  silenceTimer = window.setTimeout(() => void endTalk(true), 20000);
}

async function endTalk(sendAudio) {
  window.clearTimeout(silenceTimer);
  keepListening = false;
  if (recognition) {
    sendWhenDone = sendAudio;
    try { recognition.stop(); } catch { /* already stopped */ }
    return;
  }
  const current = recorder;
  recorder = null;
  if (!current) return;
  current.processor.onaudioprocess = null;
  current.processor.disconnect();
  current.stream.getTracks().forEach((track) => track.stop());
  const decision = silenceDecision(true, sendAudio ? 0 : 20000, heardSpeech ? "speech" : "");
  if (!sendAudio && decision.send === null) {
    await current.context.close();
    setState("idle", "Hold to talk");
    return;
  }
  if (!heardSpeech) {
    await current.context.close();
    setState("idle", "Hold to talk");
    return;
  }
  const wav = encodeWav(flatten(current.chunks), current.rate);
  await current.context.close();
  setState("thinking", "Thinking");
  const response = await fetch("/api/transcribe", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav }).catch(() => null);
  if (response && sessionLost(response)) return;
  const body = response ? await response.json().catch(() => ({})) : {};
  if (!body.text) {
    setState("idle", body.error === "recognizer_unavailable" ? "Voice recognition isn't available. Type instead." : "Hold to talk");
    return;
  }
  await ask(body.text);
}

async function ask(value) {
  value = toUrdu(value);
  await stopSpeaking();
  addLine("user", value);
  const item = addLine("assistant", "");
  setState("thinking", "Thinking");
  chatAbort = new AbortController();
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Client-Speak": "1" },
    body: JSON.stringify({ text: value }),
    signal: chatAbort.signal,
  }).catch(() => null);
  if (!response) {
    item.textContent = "I couldn't reach the assistant. Is it still running?";
    setState("idle", "Hold to talk");
    return;
  }
  if (sessionLost(response)) {
    item.textContent = "The assistant restarted. Reconnecting…";
    return;
  }
  const type = response.headers.get("content-type") || "";
  if (!response.ok || !response.body || !type.includes("text/event-stream")) {
    item.textContent = "I couldn't answer that.";
    setState("idle", "Hold to talk");
    return;
  }
  sessionStorage.removeItem("voice-reloaded");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  setState("speaking", "Speaking");
  while (true) {
    const { done, value: chunk } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done) break;
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      let payload;
      try {
        payload = JSON.parse(trimmed.slice(5));
      } catch {
        continue;
      }
      if (payload.delta) item.textContent += payload.delta;
      if (payload.replace) item.textContent = payload.replace;
      if (payload.error) item.textContent = "I couldn't answer that.";
      if (payload.done) speakHere(item.textContent);
    }
  }
  setState("idle", "Hold to talk");
}

function flatten(chunks) {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function encodeWav(samples, fromRate) {
  const rate = 16000;
  const ratio = fromRate / rate;
  const length = Math.max(1, Math.floor(samples.length / ratio));
  const pcm = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const sample = samples[Math.floor(i * ratio)] || 0;
    pcm[i] = Math.max(-1, Math.min(1, sample)) * 0x7fff;
  }
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  write(view, 0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  write(view, 8, "WAVE");
  write(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(view, 36, "data");
  view.setUint32(40, pcm.length * 2, true);
  let offset = 44;
  for (const value of pcm) {
    view.setInt16(offset, value, true);
    offset += 2;
  }
  return buffer;
}

function write(view, offset, value) {
  for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
}
