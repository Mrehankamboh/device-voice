import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { VoiceConfig } from "./config.js";
import { createHistory } from "./history.js";
import { factLine, playLine, weatherLine } from "./lookup.js";
import { cleanHeard, confirmAnswer, localAction } from "./local.js";
import { loadContacts, matchContact, normalizePhone, whatsAppUrl, whichOne, type Contact } from "./reach.js";
import { ConfigError, UpstreamError, chatComplete, type ChatResult } from "./llm.js";
import { PAIR_CODE_TTL_MS, createPairing } from "./pair/store.js";
import { bearerToken, phoneResponse } from "./pair/http.js";
import type { PhoneClient } from "./phone/actions.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { requestedDevice, toolDefinitions } from "./planner.js";
import { redactSecrets } from "./redact.js";
import { contentTypeIs, createSessionToken, fetchSiteAllowed, hostAllowed, originAllowed, sessionCookie, sessionOk } from "./session.js";
import { createSpeaker, transcribeWav, type SpeakHandle } from "./speech.js";
import { executeTurn } from "./turn.js";
import type { WindowsIo } from "./windows/actions.js";
import { chooseClick, NeedsConfirm, PolicyError } from "./windows/policy.js";

export const LOG_LIMIT = 500;
export const CONFIRM_TTL_MS = 60_000;

type Pending = { exp: number; run: () => Promise<string>; cancelled: string };

// Short, fixed sentences for the user. Details (PowerShell stderr, paths) go to the log only.
export function friendlyError(error: unknown): string {
  if (error instanceof PolicyError) {
    if (/app not found/.test(error.message)) return "I couldn't find that app.";
    if (/ambiguous app/.test(error.message)) return "More than one app matches. Say the full name.";
    if (/refused/.test(error.message)) return "I can't open that.";
    if (/control not found/.test(error.message)) return "I couldn't find that on the screen.";
    if (/password field/.test(error.message)) return "I won't type into a password field.";
  }
  return "I couldn't do that.";
}

function showPhone(phone: string): string {
  return `+${phone}`;
}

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
  stopLan?: () => Promise<void>;
  contacts?: () => Contact[];
  now?: () => number;
  whatsappDelayMs?: number;
}): Runtime {
  const now = deps.now ?? Date.now;
  const token = createSessionToken();
  const history = createHistory(20);
  const pairing = createPairing(now);
  const speaker = deps.speaker ?? createSpeaker();
  const contacts = deps.contacts ?? (() => loadContacts(ROOT));
  const logs: string[] = [];
  let active: AbortController | null = null;
  let speakHandle: SpeakHandle | null = null;
  let pending: Pending | null = null;
  let pairTimer: NodeJS.Timeout | null = null;

  function secrets(): Array<string | undefined> {
    return [deps.config.apiKey, token, ...pairing.secrets()];
  }

  function log(message: string) {
    logs.push(redactSecrets(message, secrets()));
    if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT);
  }

  // The LAN listener stays up only while a code is waiting or a paired phone still holds a valid token.
  function closeLanIfIdle() {
    if (pairing.isPending() || pairing.devices() > 0) return;
    if (pairTimer) clearTimeout(pairTimer);
    pairTimer = null;
    if (!deps.stopLan) return;
    deps.stopLan().then(
      () => log("pairing listener closed"),
      (error) => log(`pairing close failed ${error instanceof Error ? error.message : "error"}`),
    );
  }

  function holdForYes(prompt: string, run: () => Promise<string>, cancelled = "Okay, I won't do it."): string {
    pending = { exp: now() + CONFIRM_TTL_MS, run, cancelled };
    return prompt;
  }

  async function sendWhatsApp(contact: { name: string; phone: string }, message: string): Promise<string> {
    await deps.windows.openUrl(whatsAppUrl(contact.phone, message));
    await new Promise((resolve) => setTimeout(resolve, deps.whatsappDelayMs ?? 3000));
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
    return sent
      ? `Sent the WhatsApp message to ${contact.name}.`
      : `Opened WhatsApp for ${contact.name}. Press send if the message is still waiting.`;
  }

  async function dial(contact: { name: string; phone: string }): Promise<string> {
    if (!deps.windows.dial) throw new Error("dial");
    await deps.windows.dial(contact.phone);
    return contact.name === contact.phone ? `Calling ${showPhone(contact.phone)}.` : `Calling ${contact.name} (${showPhone(contact.phone)}).`;
  }

  function askToOpen(error: NeedsConfirm): string {
    const url = error.url;
    return holdForYes(error.prompt, async () => {
      await deps.windows.openUrl(url);
      return "Opened the link.";
    }, "Okay, I won't open it.");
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
    try {
      const turn = await executeTurn({
        userText: text,
        modelMessage: result.message,
        windows: deps.windows,
        phone: deps.phone,
        secrets: secrets(),
      });
      return turn.spoken;
    } catch (error) {
      // A request from the phone cannot answer the PC's yes/no question, so an unlisted site is refused.
      if (error instanceof NeedsConfirm) return "That site isn't on the usual list. Open it from the PC.";
      throw error;
    }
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
    const waiting = pending;
    pending = null;
    if (waiting && now() <= waiting.exp) {
      const answer = confirmAnswer(text);
      if (answer === "no") {
        sayNow(text, waiting.cancelled, res, aloud);
        return;
      }
      if (answer === "yes") {
        let spoken: string;
        try {
          spoken = await waiting.run();
        } catch (error) {
          log(`confirmed action failed ${error instanceof Error ? error.message : "error"}`);
          spoken = friendlyError(error);
        }
        sayNow(text, spoken, res, aloud);
        return;
      }
      // Anything else drops the waiting action and runs as a new request.
    } else if (waiting && confirmAnswer(text) === "yes") {
      sayNow(text, "That request timed out. Say it again.", res, aloud);
      return;
    }
    const local = localAction(text);
    if (local?.kind === "say") {
      sayNow(text, local.text, res, aloud);
      return;
    }
    if (local?.kind === "weather" || local?.kind === "fact" || local?.kind === "play") {
      const fetchImpl = deps.fetchImpl ?? fetch;
      let spoken = "I couldn't do that.";
      try {
        if (local.kind === "weather") spoken = await weatherLine(fetchImpl, local.place);
        if (local.kind === "fact") spoken = await factLine(local.query, fetchImpl);
        if (local.kind === "play") spoken = await playLine(local.query, (url) => deps.windows.openUrl(url), fetchImpl);
      } catch (error) {
        log(`lookup failed ${error instanceof Error ? error.message : "error"}`);
      }
      sayNow(text, spoken, res, aloud);
      return;
    }
    if (local?.kind === "call" || local?.kind === "whatsapp" || local?.kind === "chat") {
      const match = local.kind === "chat" ? null : matchContact(local.who, contacts());
      let spoken = `I don't have a number for ${local.who}. Add the name and phone in contacts.json.`;
      try {
        if (match?.kind === "ambiguous") {
          spoken = whichOne(match.names);
        } else if (match && match.kind !== "none" && local.kind === "whatsapp") {
          // Never send without a spoken yes.
          const contact = { name: match.name, phone: match.phone };
          const message = local.message;
          const label = match.kind === "number" ? showPhone(match.phone) : `${match.name} (${showPhone(match.phone)})`;
          spoken = holdForYes(`Send '${message}' to ${label}? Say yes to send.`, () => sendWhatsApp(contact, message), "Okay, I won't send it.");
        } else if (match && match.kind !== "none" && local.kind === "call") {
          const contact = { name: match.name, phone: match.phone };
          // A spoken number or an exact name dials now. A partial name match asks first.
          spoken =
            match.kind === "word"
              ? holdForYes(`Call ${match.name} (${showPhone(match.phone)})? Say yes to call.`, () => dial(contact), "Okay, I won't call.")
              : await dial(contact);
        }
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
        let spoken: string;
        if (error instanceof NeedsConfirm) {
          spoken = askToOpen(error);
        } else {
          log(`tool failed ${local.name} ${error instanceof Error ? error.message : "error"}`);
          spoken = friendlyError(error);
        }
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
      let turn: { spoken: string };
      try {
        turn = await executeTurn({
          userText: text,
          modelMessage: result.message,
          windows: deps.windows,
          phone: deps.phone,
          secrets: secrets(),
        });
      } catch (error) {
        if (!(error instanceof NeedsConfirm)) throw error;
        turn = { spoken: askToOpen(error) };
      }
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
      log(`chat error ${message} ${error instanceof Error ? error.message : ""}`.trim());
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
    const port = req.socket.localPort;
    // DNS rebinding: a page on attacker.example that resolves to 127.0.0.1 still sends its own Host.
    if (!hostAllowed(req.headers.host, port)) {
      sendJson(res, 403, { error: "host" });
      return;
    }
    if (req.method === "POST") {
      if (!originAllowed(req.headers.origin, port) || !fetchSiteAllowed(req.headers["sec-fetch-site"])) {
        sendJson(res, 403, { error: "origin" });
        return;
      }
      // text/plain and form posts skip the CORS preflight, so the API takes JSON only (and WAV for audio).
      const type = url.pathname === "/api/transcribe" ? "audio/wav" : "application/json";
      if (!contentTypeIs(req.headers["content-type"], type)) {
        sendJson(res, 415, { error: "content_type" });
        return;
      }
    }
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
          if (pairTimer) clearTimeout(pairTimer);
          pairTimer = setTimeout(closeLanIfIdle, PAIR_CODE_TTL_MS + 1_000);
          pairTimer.unref();
          sendJson(res, 200, { code, host: lan.host, port: lan.port, fingerprint: lan.fingerprint });
        } catch (error) {
          log(`pairing failed ${error instanceof Error ? error.message : "error"}`);
          sendJson(res, 500, { error: "pairing_failed" });
        }
      })();
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/pair/revoke") {
      pairing.revokeAll();
      log("paired phones forgotten");
      closeLanIfIdle();
      sendJson(res, 200, { ok: true });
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
    // The phone app is not a browser: it sends no Origin, it posts JSON, and it addresses the LAN IP it was shown.
    // A browser page on the LAN (or one rebinding a name to this IP) fails at least one of these.
    const local = `${(req.socket.localAddress ?? "").replace(/^::ffff:/, "")}:${req.socket.localPort}`;
    if ((req.headers.host ?? "").trim().toLowerCase() !== local || req.headers.origin !== undefined) {
      sendJson(res, 403, { error: "origin" });
      return;
    }
    if (req.method === "POST" && !contentTypeIs(req.headers["content-type"], "application/json")) {
      sendJson(res, 415, { error: "content_type" });
      return;
    }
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
          log("paired a device");
          sendJson(res, 200, { token: deviceToken });
        } catch (error) {
          const reason = error instanceof Error ? error.message : "pair_failed";
          log(`pair refused ${reason}`);
          if (reason === "too many attempts") sendJson(res, 429, { error: "too_many_attempts" });
          else sendJson(res, 401, { error: reason === "expired" ? "expired" : "wrong_code" });
          if (reason === "too many attempts" || reason === "expired") closeLanIfIdle();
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
