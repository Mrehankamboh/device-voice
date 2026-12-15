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

test("shell commands and paths are refused", () => {
  assert.equal(plan("open cmd /c notepad").type, "refuse");
  assert.equal(plan("open C:\\Windows\\System32\\cmd.exe").type, "refuse");
  assert.equal(plan("open https://user:pass@example.com").type, "refuse");
  assert.equal(plan("open powershell").type, "open-named");
});

test("installed apps open by name and shortcuts stay in the Start menu", async () => {
  const { shortcutAllowed, appIdAllowed } = require("./registry.cjs");
  assert.equal(plan("open whatsapp").type, "open-named");
  assert.equal(plan("open whatsapp").name, "whatsapp");
  const calls = [];
  const opened = await run("open whatsapp", { openNamed: (name) => { calls.push(name); return `Opened ${name}.`; } });
  assert.equal(opened.say, "Opened whatsapp.");
  assert.deepEqual(calls, ["whatsapp"]);
  const root = "C:\\Users\\Test\\Start Menu";
  assert.equal(shortcutAllowed(`${root}\\Programs\\WhatsApp.lnk`, [root]), true);
  assert.equal(shortcutAllowed("C:\\Windows\\System32\\cmd.exe", [root]), false);
  assert.equal(shortcutAllowed(`${root}\\..\\cmd.lnk`, [root]), false);
  assert.equal(appIdAllowed("5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"), true);
  assert.equal(appIdAllowed("cmd /c notepad"), false);
  const { appTarget } = require("./registry.cjs");
  assert.equal(appTarget("{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\magnify.exe").includes("magnify.exe"), true);
  assert.equal(appTarget("https://example.com/docs"), "https://example.com/docs");
  assert.equal(appTarget("https://user:pass@example.com/"), "");
  assert.equal(plan("open facebook").type, "open-named");
  assert.equal(require("./registry.cjs").siteFor("chatgpt"), "https://chatgpt.com/");
  assert.equal(require("./registry.cjs").siteFor("chat gpt"), "https://chatgpt.com/");
  assert.equal(plan("open Movies & TV").type, "open-named");
  assert.equal(plan("open Sticky Notes (new)").name, "sticky notes (new)");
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
