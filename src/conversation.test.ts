import assert from "node:assert/strict";
import { test } from "node:test";
import { createHistory } from "./history.js";
import { chatComplete } from "./llm.js";
import { onSilence } from "./listening.js";
import { createSpeaker, powershellArgs, SPEAK_SCRIPT } from "./speech.js";

test("history drops turns older than 20 and never includes the API key", () => {
  const history = createHistory(20);
  const key = "sk-test-secret";
  history.add({ role: "user", content: `the key is ${key}` }, [key]);
  for (let i = 0; i < 25; i += 1) history.add({ role: "user", content: `turn ${i}` }, [key]);
  assert.equal(history.size(), 20);
  const payload = JSON.stringify(history.messages("system", [key]));
  assert.equal(payload.includes(key), false);
  assert.equal(payload.includes("turn 0"), false);
  assert.equal(payload.includes("turn 24"), true);
});

test("aborting chat ends the outbound request", async () => {
  const controller = new AbortController();
  let aborted = false;
  const pending = chatComplete({
    apiKey: "sk-test-secret",
    apiBase: "https://llm.example/v1",
    model: "local",
    messages: [{ role: "user", content: "hi" }],
    signal: controller.signal,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      }),
  });
  controller.abort();
  await assert.rejects(pending);
  assert.equal(aborted, true);
});

test("silence timeout does not send empty text", () => {
  const quiet = onSilence({ listening: true, silenceMs: 20_000, transcript: "   " });
  assert.equal(quiet.listening, false);
  assert.equal(quiet.send, null);
  const spoken = onSilence({ listening: true, silenceMs: 20_000, transcript: "open notepad" });
  assert.equal(spoken.send, "open notepad");
  const early = onSilence({ listening: true, silenceMs: 1000, transcript: "" });
  assert.equal(early.listening, true);
  assert.equal(early.send, null);
});

test("speech text goes to stdin and not the process arguments", () => {
  let argv: string[] = [];
  let written = "";
  let killed = false;
  const speaker = createSpeaker((args) => {
    argv = args;
    return {
      stdin: {
        write(chunk: string) {
          written += chunk;
        },
        end() {},
      },
      kill() {
        killed = true;
      },
    };
  });
  speaker.speak("secret phrase");
  assert.equal(written, "secret phrase");
  assert.equal(argv.some((part) => part.includes("secret phrase")), false);
  assert.deepEqual(argv, powershellArgs(SPEAK_SCRIPT));
  speaker.stop();
  assert.equal(killed, true);
});
