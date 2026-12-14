const { spawn } = require("child_process");
const assert = require("node:assert/strict");
const { run } = require("./registry.cjs");

const api = "http://127.0.0.1:3040";
const pids = [];

async function login() {
  const response = await fetch(`${api}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "demo@voice.local", password: "demo" }),
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  return body.token;
}

async function main() {
  const token = await login();
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const time = await run("what time is it", {}, new Date("2026-12-14T16:05:00"));
  assert.match(time.say, /It is/);
  const info = await run("system info", { system: () => "Windows workstation" });
  assert.equal(info.say, "Windows workstation");
  const opened = await run("open notepad", {
    spawn: (file, args) => {
      assert.equal(file, "C:\\Windows\\System32\\notepad.exe");
      const child = spawn(file, args, { shell: false });
      pids.push(child.pid);
    },
    confirm: () => false,
  });
  assert.equal(opened.say, "Opened Notepad.");
  const chat = await run("Tell me a short fact", {
    chat: async (text) => {
      const response = await fetch(`${api}/ai/turn`, { method: "POST", headers, body: JSON.stringify({ text }) });
      const body = await response.json();
      assert.equal(body.source, "unavailable");
      assert.match(body.text, /GEMINI_API_KEY/);
      return { say: body.text, source: body.source };
    },
  });
  assert.match(chat.say, /GEMINI_API_KEY/);
  const reminder = await run("remind me to call the client", {
    addReminder: async (title, dueAt) => {
      const response = await fetch(`${api}/reminders`, { method: "POST", headers, body: JSON.stringify({ title, dueAt }) });
      assert.equal(response.status, 201);
      return { say: `Reminder saved: ${title}.`, source: "command" };
    },
  });
  assert.match(reminder.say, /Reminder saved/);
  const history = await fetch(`${api}/history`, { headers });
  const rows = await history.json();
  assert.ok(rows.length >= 1);
  console.log("windows workflow passed");
}

main().finally(() => {
  for (const pid of pids) {
    try {
      process.kill(pid);
    } catch {
      // The app may already have closed.
    }
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
