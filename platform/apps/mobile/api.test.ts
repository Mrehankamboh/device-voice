import assert from "node:assert/strict";
import test from "node:test";
import { createApi } from "./api.ts";
import { wavFromPcm } from "./wav.ts";

const base = process.env.VOICE_API || "http://127.0.0.1:3040";

async function account(platform: "android" | "ios") {
  const api = createApi(base, "development");
  const email = `${platform}-phase4@voice.local`;
  try {
    await api.register(email, platform === "android" ? "Android phone" : "iPhone", "phase4-pass");
  } catch (error) {
    assert.match(String(error), /already exists/);
    await api.login(email, "phase4-pass");
  }
  return api;
}

test("Android signs in, syncs the phone, chats, and stores a reminder", async () => {
  const api = await account("android");
  const devices = await api.syncDevice("android", "Android phone");
  assert.ok(devices.some((item) => item.platform === "android"));
  await api.setMic("granted");
  const turn = await api.chat("what time is it");
  assert.match(turn.text, /It is/);
  assert.equal(turn.source, "command");
  const reminder = await api.addReminder("Android phase 4", new Date(Date.now() + 60 * 60 * 1000).toISOString());
  const rows = await api.reminders();
  assert.ok(rows.some((item) => item.id === reminder.id));
  const history = await api.history();
  assert.ok(history.some((item) => item.id === turn.conversationId));
  // Piper and whisper.cpp are optional on the PC: accept either the "not installed" path or a real result.
  const spoken = await api.speak("Ready.");
  assert.ok(spoken.engine === "device" || (spoken.engine === "piper" && spoken.audio.byteLength > 0));
  try {
    const heard = await api.transcribe(wavFromPcm(new Int16Array(1600), 16000));
    assert.equal(typeof heard.text, "string");
  } catch (error) {
    assert.match(String(error), /whisper\.cpp/);
  }
});

test("iOS uses the same local account API and does not receive a Gemini key", async () => {
  const api = await account("ios");
  const devices = await api.syncDevice("ios", "iPhone");
  assert.ok(devices.some((item) => item.platform === "ios"));
  const settings = await api.settings();
  assert.equal(typeof settings.model, "string");
  assert.equal(JSON.stringify(settings).includes("AIza"), false);
  const turn = await api.chat("what is the date");
  assert.match(turn.text, /Today is/);
  const me = await api.me();
  assert.equal(me.email, "ios-phase4@voice.local");
  const stopped = await api.interrupt();
  assert.equal(stopped.state, "interrupted");
});
