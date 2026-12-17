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
  assert.equal(plan("hey nova open whatsapp").type, "open-link");
  assert.equal(plan("hey nova open facebook").type, "open-named");
  assert.equal(plan("open whatsapp").type, "open-link");
  assert.equal(plan("open whatsapp").url, "https://web.whatsapp.com/");
  assert.equal(plan("add milk and eggs in excel").type, "excel-add");
  assert.equal(plan("open website bbc.com").type, "open-url");
  const calls = [];
  const opened = await run("open whatsapp", {
    contacts: [],
    phoneCalls: false,
    spawn: (file, args) => calls.push({ file, args }),
  });
  assert.equal(opened.say, "Opened WhatsApp chats.");
  assert.equal(calls[0].file, "C:\\Windows\\explorer.exe");
  assert.deepEqual(calls[0].args, ["https://web.whatsapp.com/"]);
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

test("calls and WhatsApp chats use a saved number and never a shell", async () => {
  const contacts = [{ name: "Ali", phone: "0300 111 2233" }];
  const chat = plan("open whatsapp chat with ali", new Date(), { contacts, phoneCalls: false });
  assert.equal(chat.url, "https://web.whatsapp.com/send?phone=923001112233");
  assert.equal(chat.say, "Opened the WhatsApp chat with Ali.");
  const message = plan("message ali on whatsapp", new Date(), { contacts });
  assert.equal(message.url, chat.url);
  const onWhatsapp = plan("call ali on whatsapp", new Date(), { contacts, phoneCalls: true });
  assert.equal(onWhatsapp.type, "whatsapp-number");
  assert.equal(onWhatsapp.phone, "923001112233");
  assert.equal(onWhatsapp.call, true);
  const dial = plan("call 03001112233", new Date(), { contacts: [], phoneCalls: true });
  assert.equal(dial.url, "tel:+923001112233");
  assert.equal(dial.say, "Calling 03001112233.");
  const fallback = plan("call ali", new Date(), { contacts, phoneCalls: false });
  assert.equal(fallback.type, "whatsapp-number");
  assert.equal(fallback.phone, "923001112233");
  assert.equal(plan("call sara", new Date(), { contacts }).call, true);
  const named = plan("now do you call of shakaib arsalan");
  assert.equal(named.type, "whatsapp-search");
  assert.equal(named.who, "shakaib arsalan");
  assert.equal(named.call, true);
  const number = plan("now daiel this +92 303 2862895 number call in whatsapp.");
  assert.equal(number.type, "whatsapp-number");
  assert.equal(number.phone, "923032862895");
  assert.equal(number.call, true);
  assert.equal(plan("open whatsapp chat with arham", new Date(), { contacts: [] }).type, "whatsapp-search");
  assert.equal(plan("search arham in whatsapp search bar").who, "arham");
  const hello = plan('message Arham "Hello" on whatsapp', new Date(), { contacts: [] });
  assert.equal(hello.type, "whatsapp-search");
  assert.equal(hello.who, "Arham");
  assert.equal(hello.text, "Hello");
  assert.equal(hello.call, false);
  assert.equal(plan('message Arham "hello; calc" on whatsapp').type, "refuse");
  assert.equal(plan("search arham; calc in whatsapp").type, "refuse");
  assert.equal(plan("call ali; calc", new Date(), { contacts }).type, "refuse");
  assert.equal(plan("remind me to call the client").type, "reminder");
  const calls = [];
  const opened = await run("call ali on whatsapp", {
    contacts,
    phoneCalls: true,
    searchWhatsapp: (who) => {
      calls.push(who);
      return "Calling 923001112233 on WhatsApp.";
    },
    spawn: () => { throw new Error("a call must not open a shell link"); },
  });
  assert.equal(opened.say, "Calling 923001112233 on WhatsApp.");
  assert.deepEqual(calls, ["923001112233"]);
  const seen = [];
  const searched = await run("search arham in whatsapp search bar", {
    contacts: [],
    searchWhatsapp: (who) => {
      seen.push(who);
      return "Opening the WhatsApp chat with arham.";
    },
    spawn: () => { throw new Error("search must not open a shell link"); },
  });
  assert.deepEqual(seen, ["arham"]);
  assert.equal(searched.say, "Opening the WhatsApp chat with arham.");
  const sent = [];
  const wrote = await run('message Arham "Hello" on whatsapp', {
    contacts: [],
    searchWhatsapp: (who, options) => {
      sent.push([who, options.text]);
      return 'Sent "Hello" to Arham on WhatsApp.';
    },
    spawn: () => { throw new Error("a message must not open a shell link"); },
  });
  assert.deepEqual(sent, [["Arham", "Hello"]]);
  assert.equal(wrote.say, 'Sent "Hello" to Arham on WhatsApp.');
});

test("time and system stay local", async () => {
  const time = await run("what time is it", {}, new Date("2026-12-14T15:05:00"));
  assert.match(time.say, /It is/);
  const info = await run("system info", { system: () => "Windows workstation" });
  assert.equal(info.say, "Windows workstation");
});
