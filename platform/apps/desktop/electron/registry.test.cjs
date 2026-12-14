const assert = require("node:assert/strict");
const test = require("node:test");
const { plan, run } = require("./registry.cjs");

test("allowlisted apps do not use a shell", async () => {
  const calls = [];
  const result = await run("open notepad", {
    spawn: (file, args) => calls.push({ file, args }),
    confirm: () => false,
  });
  assert.equal(result.say, "Opened Notepad.");
  assert.equal(calls[0].file, "C:\\Windows\\System32\\notepad.exe");
  assert.deepEqual(calls[0].args, []);
});

test("settings stay closed unless confirmed", async () => {
  const calls = [];
  const cancelled = await run("open settings", { spawn: (file, args) => calls.push({ file, args }), confirm: () => false });
  assert.equal(cancelled.say, "Cancelled.");
  assert.equal(calls.length, 0);
  await run("open settings", { spawn: (file, args) => calls.push({ file, args }), confirm: () => true });
  assert.deepEqual(calls[0].args, ["ms-settings:"]);
});

test("shell and paths are refused", () => {
  assert.equal(plan("open cmd /c notepad").type, "refuse");
  assert.equal(plan("open C:\\Windows\\System32\\cmd.exe").type, "refuse");
  assert.equal(plan("open powershell").type, "refuse");
  assert.equal(plan("open https://user:pass@example.com").type, "refuse");
});

test("known sites are not sensitive and other https sites are", () => {
  assert.equal(plan("open example").sensitive, false);
  assert.equal(plan("open https://example.com/").url.startsWith("https://example.com/"), true);
  assert.equal(plan("open https://unknown.example/").sensitive, true);
});

test("time and system stay local", async () => {
  const time = await run("what time is it", {}, new Date("2026-12-14T15:05:00"));
  assert.match(time.say, /It is/);
  const info = await run("system info", { system: () => "Windows workstation" });
  assert.equal(info.say, "Windows workstation");
});
