import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { VoiceConfig } from "./config.js";
import { createHistory } from "./history.js";
import { factLine, playLine, weatherLine } from "./lookup.js";
import { cleanHeard, localAction } from "./local.js";
import { findContact, loadContacts, normalizePhone, whatsAppUrl } from "./reach.js";
import { ConfigError, UpstreamError, chatComplete, type ChatResult } from "./llm.js";
import { createPairing } from "./pair/store.js";
import { bearerToken, phoneResponse } from "./pair/http.js";
import type { PhoneClient } from "./phone/actions.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { requestedDevice, toolDefinitions } from "./planner.js";
import { redactSecrets } from "./redact.js";
import { createSessionToken, sessionCookie, sessionOk } from "./session.js";
import { createSpeaker, transcribeWav, type SpeakHandle } from "./speech.js";
import { executeTurn } from "./turn.js";
import type { WindowsIo } from "./windows/actions.js";
import { chooseClick } from "./windows/policy.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");

const FILES: Record<string, { name: string; type: string }> = {
  "/": { name: "index.html", type: "text/html; charset=utf-8" },
  "/app.css": { name: "app.css", type: "text/css; charset=utf-8" },
  "/app.js": { name: "app.js", type: "text/javascript; charset=utf-8" },
};

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self'; base-uri 'none'; form-action 'self'";

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type Runtime = {
  ui: http.RequestListener;
  phone: http.RequestListener;
  sessionToken: string;
  logs: string[];
};

export function createRuntime(deps: {
  config: VoiceConfig;
  fetchImpl?: FetchLike;
  windows: WindowsIo;
  phone: PhoneClient;
  speaker?: ReturnType<typeof createSpeaker>;
  startLan?: () => Promise<{ host: string; port: number; fingerprint: string }>;
}): Runtime {
  const token = createSessionToken();
  const history = createHistory(20);
  const pairing = createPairing();
  const speaker = deps.speaker ?? createSpeaker();
  const logs: string[] = [];
  let active: AbortController | null = null;
  let speakHandle: SpeakHandle | null = null;

  function secrets(): Array<string | undefined> {
    return [deps.config.apiKey, token, ...pairing.secrets()];
  }

  function log(message: string) {
    logs.push(redactSecrets(message, secrets()));
  }

  async function replyTo(text: string, signal: AbortSignal): Promise<string> {
    const result: ChatResult = await chatComplete({
      apiKey: deps.config.apiKey,
      apiBase: deps.config.apiBase,
      model: deps.config.model,
      messages: history.messages(SYSTEM_PROMPT, secrets()),
      tools: toolDefinitions(requestedDevice(text)),
      signal,
      fetchImpl: deps.fetchImpl,
    });
    const turn = await executeTurn({
      userText: text,
      modelMessage: result.message,
      windows: deps.windows,
      phone: deps.phone,
      secrets: secrets(),
    });
    return turn.spoken;
  }

  function stopAll() {
    active?.abort();
    speakHandle?.kill();
    speaker.stop();
    speakHandle = null;
  }

  function beginSse(res: http.ServerResponse) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": CSP,
    });
  }

  function sayNow(text: string, spoken: string, res: http.ServerResponse, aloud = true) {
    history.add({ role: "user", content: text }, secrets());
    history.add({ role: "assistant", content: spoken }, secrets());
    beginSse(res);
    res.write(`data: ${JSON.stringify({ replace: spoken })}\n\n`);
    if (aloud) speakHandle = speaker.speak(spoken);
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  }

  async function handleChat(req: http.IncomingMessage, res: http.ServerResponse, text: string) {
    stopAll();
    const aloud = req.headers["x-client-speak"] !== "1";
    text = cleanHeard(text);
    const local = localAction(text);
    if (local?.kind === "say") {
      sayNow(text, local.text, res, aloud);
      return;
    }
    if (local?.kind === "weather" || local?.kind === "fact" || local?.kind === "play") {
      const fetchImpl = deps.fetchImpl ?? fetch;
      let spoken = "I couldn't do that.";
      try {
        if (local.kind === "weather") spoken = await weatherLine(fetchImpl);
        if (local.kind === "fact") spoken = await factLine(local.query, fetchImpl);
        if (local.kind === "play") spoken = await playLine(local.query, (url) => deps.windows.openUrl(url), fetchImpl);
      } catch (error) {
        log(`lookup failed ${error instanceof Error ? error.message : "error"}`);
      }
      sayNow(text, spoken, res, aloud);
      return;
    }
    if (local?.kind === "call" || local?.kind === "whatsapp" || local?.kind === "chat") {
      const contact = local.kind === "chat" ? null : findContact(local.who, loadContacts(ROOT));
      let spoken = `I don't have a number for ${local.who}. Add the name and phone in contacts.json.`;
      try {
        if (local.kind === "chat") {
          const phone = normalizePhone(local.who);
          if (phone) {
            await deps.windows.openUrl(`https://wa.me/${phone}`);
            spoken = "Opened that WhatsApp chat.";
          } else if (!deps.windows.whatsappSearch) {
            spoken = "I couldn't open that WhatsApp chat.";
          } else {
            await deps.windows.whatsappSearch(local.who);
            spoken = `Opened the ${local.who} chat in WhatsApp.`;
          }
        }
        if (contact && local.kind === "call") {
          if (!deps.windows.dial) throw new Error("dial");
          await deps.windows.dial(contact.phone);
          spoken = `Calling ${contact.name}.`;
        }
        if (contact && local.kind === "whatsapp") {
          await deps.windows.openUrl(whatsAppUrl(contact.phone, local.message));
          await new Promise((resolve) => setTimeout(resolve, 3000));
          let sent = false;
          if (deps.windows.focusWindow) {
            try {
              await deps.windows.focusWindow("WhatsApp");
              const point = chooseClick(await deps.windows.uiDump(), "Send");
              await deps.windows.click(point.x, point.y);
              sent = true;
            } catch {
              sent = false;
            }
          }
          spoken = sent
            ? `Sent the WhatsApp message to ${contact.name}.`
            : `Opened WhatsApp for ${contact.name}. Press send if the message is still waiting.`;
        }
      } catch (error) {
        log(`reach failed ${error instanceof Error ? error.message : "error"}`);
        spoken = local.kind === "call" ? "I couldn't start the call." : local.kind === "chat" ? "I couldn't open that chat in WhatsApp." : "I couldn't open WhatsApp.";
      }
      sayNow(text, spoken, res, aloud);
      return;
    }
    if (local?.kind === "tool") {
      history.add({ role: "user", content: text }, secrets());
      beginSse(res);
      try {
        const turn = await executeTurn({
          userText: text,
          modelMessage: { tool_calls: [{ function: { name: local.name, arguments: JSON.stringify(local.args) } }] },
          windows: deps.windows,
          phone: deps.phone,
          secrets: secrets(),
        });
        history.add({ role: "assistant", content: turn.spoken }, secrets());
        res.write(`data: ${JSON.stringify({ replace: turn.spoken })}\n\n`);
        if (aloud) speakHandle = speaker.speak(turn.spoken);
      } catch (error) {
        const spoken = error instanceof Error ? error.message : "I couldn't do that.";
        history.add({ role: "assistant", content: spoken }, secrets());
        res.write(`data: ${JSON.stringify({ replace: spoken })}\n\n`);
        if (aloud) speakHandle = speaker.speak(spoken);
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
      return;
    }
    if (!deps.config.apiKey) {
      sayNow(text, "I can change the YouTube song, call a saved contact, send a WhatsApp message, tell the weather, and answer a short fact. Add a model key in .env for longer answers.", res, aloud);
      return;
    }
    const controller = new AbortController();
    active = controller;
    history.add({ role: "user", content: text }, secrets());
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": CSP,
    });
    req.on("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    try {
      let streamed = "";
      const result = await chatComplete({
        apiKey: deps.config.apiKey,
        apiBase: deps.config.apiBase,
        model: deps.config.model,
        messages: history.messages(SYSTEM_PROMPT, secrets()),
        tools: toolDefinitions(requestedDevice(text)),
        signal: controller.signal,
        fetchImpl: deps.fetchImpl,
        onDelta(delta) {
          const clean = redactSecrets(delta, secrets());
          streamed += clean;
          res.write(`data: ${JSON.stringify({ delta: clean })}\n\n`);
        },
      });
      const turn = await executeTurn({
        userText: text,
        modelMessage: result.message,
        windows: deps.windows,
        phone: deps.phone,
        secrets: secrets(),
      });
      history.add({ role: "assistant", content: turn.spoken }, secrets());
      if (turn.spoken !== streamed) {
        res.write(`data: ${JSON.stringify({ replace: turn.spoken })}\n\n`);
      }
      if (!controller.signal.aborted && aloud) {
        speakHandle = speaker.speak(turn.spoken);
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (error) {
      const aborted = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      if (aborted) {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ done: true, aborted: true })}\n\n`);
          res.end();
        }
        return;
      }
      const message = error instanceof ConfigError || error instanceof UpstreamError ? error.message : "chat_failed";
      log(`chat error ${message}`);
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: redactSecrets(message, secrets()) })}\n\n`);
        res.end();
      }
    } finally {
      if (active === controller) active = null;
    }
  }

  const ui: http.RequestListener = (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const secureHeaders = {
      "Content-Security-Policy": CSP,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    };
    if (req.method === "GET" && FILES[url.pathname]) {
      const file = FILES[url.pathname];
      const body = fs.readFileSync(path.join(PUBLIC, file.name));
      res.writeHead(200, {
        ...secureHeaders,
        "Content-Type": file.type,
        "Set-Cookie": sessionCookie(token),
      });
      res.end(body);
      return;
    }
    if (!sessionOk(req.headers.cookie, token)) {
      sendJson(res, 401, { error: "session" });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/stop") {
      stopAll();
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/pair/start") {
      void (async () => {
        if (!deps.startLan) {
          sendJson(res, 503, { error: "pairing_unavailable" });
          return;
        }
        try {
          const code = pairing.start();
          const lan = await deps.startLan();
          log("pairing started");
          sendJson(res, 200, { code, host: lan.host, port: lan.port, fingerprint: lan.fingerprint });
        } catch (error) {
          log(`pairing failed ${error instanceof Error ? error.message : "error"}`);
          sendJson(res, 500, { error: "pairing_failed" });
        }
      })();
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/chat") {
      void readBody(req, 100_000).then((raw) => {
        const text = readText(raw);
        if (!text) {
          sendJson(res, 400, { error: "empty" });
          return;
        }
        return handleChat(req, res, text);
      }).catch(() => sendJson(res, 400, { error: "bad_body" }));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/transcribe") {
      void readBody(req, 5_000_000).then(async (audio) => {
        if (!isWav(audio)) {
          sendJson(res, 400, { error: "wav_required" });
          return;
        }
        const wavPath = path.join(os.tmpdir(), `device-voice-${createSessionToken()}.wav`);
        await fs.promises.writeFile(wavPath, audio);
        try {
          const result = await transcribeWav(wavPath);
          sendJson(res, 200, result);
        } catch (error) {
          log(`transcribe failed ${error instanceof Error ? error.message : "error"}`);
          sendJson(res, 200, { error: "recognizer_unavailable" });
        } finally {
          await fs.promises.unlink(wavPath).catch(() => undefined);
        }
      }).catch(() => sendJson(res, 400, { error: "bad_audio" }));
      return;
    }
    sendJson(res, 404, { error: "not_found" });
  };

  const phone: http.RequestListener = (req, res) => {
    const url = new URL(req.url ?? "/", "https://phone.local");
    if (req.method === "POST" && url.pathname === "/pair") {
      void readBody(req, 4_000).then((raw) => {
        let code = "";
        try {
          code = String((JSON.parse(raw.toString("utf8")) as { code?: string }).code ?? "");
        } catch {
          sendJson(res, 400, { error: "bad_body" });
          return;
        }
        try {
          const deviceToken = pairing.redeem(code);
          log(`paired device ${deviceToken}`);
          sendJson(res, 200, { token: deviceToken });
        } catch (error) {
          const reason = error instanceof Error ? error.message : "pair_failed";
          log(`pair refused ${reason}`);
          sendJson(res, 401, { error: reason === "expired" ? "expired" : "wrong_code" });
        }
      }).catch(() => sendJson(res, 400, { error: "bad_body" }));
      return;
    }
    if (req.method === "POST" && url.pathname === "/v1/turn") {
      const deviceToken = bearerToken(req.headers.authorization);
      if (!pairing.verify(deviceToken ?? undefined)) {
        log("phone turn rejected");
        sendJson(res, 401, { error: "token" });
        return;
      }
      void readBody(req, 100_000).then(async (raw) => {
        const text = readText(raw);
        if (!text) {
          sendJson(res, 400, { error: "empty" });
          return;
        }
        if (!deps.config.apiKey) {
          sendJson(res, 400, phoneResponse("The assistant has no API key on this PC.", secrets()));
          return;
        }
        const controller = new AbortController();
        try {
          history.add({ role: "user", content: text }, secrets());
          const spoken = await replyTo(text, controller.signal);
          history.add({ role: "assistant", content: spoken }, secrets());
          log(`phone reply ${spoken}`);
          sendJson(res, 200, phoneResponse(spoken, secrets()));
        } catch (error) {
          const message = error instanceof Error ? error.message : "chat_failed";
          log(`phone error ${message}`);
          sendJson(res, 502, phoneResponse("I couldn't answer that.", secrets()));
        }
      }).catch(() => sendJson(res, 400, { error: "bad_body" }));
      return;
    }
    sendJson(res, 404, { error: "not_found" });
  };

  return { ui, phone, sessionToken: token, logs };
}

function readText(raw: Buffer): string {
  try {
    const parsed = JSON.parse(raw.toString("utf8")) as { text?: string };
    return typeof parsed.text === "string" ? parsed.text.trim() : "";
  } catch {
    return "";
  }
}

function isWav(audio: Buffer): boolean {
  return audio.length > 44 && audio.toString("ascii", 0, 4) === "RIFF" && audio.toString("ascii", 8, 12) === "WAVE";
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  if (res.writableEnded || res.headersSent) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": CSP,
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
