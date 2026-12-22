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
  // README: Command Prompt, PowerShell, and system tools are refused.
  assert.equal(plan("open powershell").type, "refuse");
});

test("command prompt, powershell, terminals and system tools are refused by name and by target", async () => {
  const { deniedName, deniedTarget, deniedAppId, namedTargetAllowed, checkFoundApp, openByName } = require("./registry.cjs");
  for (const name of [
    "command prompt", "cmd", "powershell", "windows powershell", "pwsh", "windows terminal", "terminal", "run",
    "registry editor", "regedit", "task scheduler", "computer management", "services", "mmc", "group policy",
    "windows script host", "wscript", "cscript", "bash", "wsl", "git bash", "developer command prompt for vs 2022",
    "uninstall zoom",
  ]) {
    assert.equal(plan(`open ${name}`).type, "refuse", name);
    assert.equal(deniedName(name), true, name);
  }
  for (const name of ["spotify", "microsoft edge", "calculator", "movies & tv", "runescape"]) assert.equal(deniedName(name), false, name);
  assert.equal(deniedTarget("C:\\Windows\\System32\\cmd.exe"), true);
  assert.equal(deniedTarget("%SystemRoot%\\system32\\WindowsPowerShell\\v1.0\\powershell.exe"), true);
  assert.equal(deniedTarget("C:\\Windows\\system32\\services.msc"), true);
  assert.equal(deniedTarget("C:\\Program Files\\Spotify\\Spotify.exe"), false);
  assert.equal(deniedAppId("Microsoft.WindowsTerminal_8wekyb3d8bbwe!App"), true);
  assert.equal(deniedAppId("{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\cmd.exe"), true);
  assert.equal(deniedAppId("5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"), false);
  const root = "C:\\Users\\Test\\Start Menu";
  // A harmless-looking shortcut name whose resolved target is cmd.exe is still refused.
  assert.deepEqual(checkFoundApp(`lnk|${root}\\Programs\\Tools.lnk|C:\\Windows\\System32\\cmd.exe`, "tools", [root]), { denied: true });
  assert.deepEqual(checkFoundApp(`lnk|${root}\\Programs\\System Tools\\Command Prompt.lnk|`, "command", [root]), { denied: true });
  assert.equal(checkFoundApp(`lnk|${root}\\Programs\\Spotify.lnk|C:\\Program Files\\Spotify\\Spotify.exe`, "spotify", [root]).args[0], `${root}\\Programs\\Spotify.lnk`);
  assert.deepEqual(checkFoundApp("app|Microsoft.WindowsTerminal_8wekyb3d8bbwe!App|Terminal", "term"), { denied: true });
  assert.equal(namedTargetAllowed(`${root}\\Programs\\Spotify.lnk`, [root]), true);
  assert.equal(namedTargetAllowed(`${root}\\Programs\\Windows PowerShell.lnk`, [root]), false);
  assert.equal(namedTargetAllowed("shell:AppsFolder\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App", [root]), true);
  assert.equal(namedTargetAllowed("shell:AppsFolder\\Microsoft.WindowsTerminal_8wekyb3d8bbwe!App", [root]), false);
  const spawned = [];
  const said = await openByName("power", (file, args) => spawned.push([file, args]), () => true, async () => ({ denied: true }));
  assert.match(said, /not opened by voice/);
  assert.equal(spawned.length, 0);
});

test("guessed web addresses open only after confirmation", async () => {
  const { siteFor, guessSite, openByName, knownSiteUrl } = require("./registry.cjs");
  assert.equal(siteFor("paypa1"), "");
  assert.equal(guessSite("paypa1"), "https://paypa1.com/");
  assert.equal(guessSite("chatgpt"), "");
  assert.equal(knownSiteUrl("https://chatgpt.com/"), true);
  assert.equal(knownSiteUrl("https://paypa1.com/"), false);
  const spawned = [];
  const spawnImpl = (file, args) => spawned.push([file, args]);
  const noApp = async () => null;
  const asked = [];
  const refused = await openByName("paypa1", spawnImpl, (action) => { asked.push(action); return false; }, noApp);
  assert.equal(refused, "Cancelled.");
  assert.equal(spawned.length, 0);
  assert.equal(asked[0].url, "https://paypa1.com/");
  assert.equal(await openByName("paypa1", spawnImpl, undefined, noApp), "Cancelled.");
  assert.equal(spawned.length, 0);
  assert.equal(await openByName("paypa1", spawnImpl, async () => true, noApp), "Opened paypa1.com.");
  assert.deepEqual(spawned[0], ["C:\\Windows\\explorer.exe", ["https://paypa1.com/"]]);
  const known = [];
  assert.equal(await openByName("chatgpt", (file, args) => known.push(args[0]), () => { throw new Error("known sites do not ask"); }, noApp), "Opened chatgpt.");
  assert.deepEqual(known, ["https://chatgpt.com/"]);
});

test("questions and requests for later are not calls", () => {
  const contacts = [{ name: "Sara", phone: "0300 555 6677" }];
  for (const text of [
    "who did I call yesterday",
    "what is the phone number of pizza hut",
    "can you call me later",
    "call me back",
    "call me",
    "how do I call sara",
    "did sara call",
    "when did sara call",
    "why did you call",
    "call sara tomorrow",
  ]) {
    const action = plan(text, new Date(), { contacts, phoneCalls: false });
    assert.equal(action.call, undefined, text);
    assert.notEqual(action.type, "whatsapp-search", text);
    assert.notEqual(action.type, "whatsapp-number", text);
    assert.notEqual(action.type, "open-link", text);
  }
  for (const text of ["call sara", "phone sara", "dial sara", "ring sara", "video call sara", "can you call sara", "sara ko call karo", "sara ko phone kar do", "make a call to sara"]) {
    const action = plan(text, new Date(), { contacts, phoneCalls: false });
    assert.equal(action.type, "whatsapp-number", text);
    assert.equal(action.phone, "923005556677", text);
    assert.equal(action.call, true, text);
  }
});

test("saved contacts match exactly or by whole word and ask when ambiguous", () => {
  const { resolvePerson } = require("./registry.cjs");
  const contacts = [
    { name: "Natalia", phone: "0300 111 0001" },
    { name: "Ali Khan", phone: "0300 111 0002" },
    { name: "Ali Raza", phone: "0300 111 0003" },
    { name: "Arham", phone: "0300 111 0004" },
  ];
  assert.equal(resolvePerson("natalia", contacts).phone, "923001110001");
  assert.equal(resolvePerson("khan", contacts).label, "Ali Khan");
  assert.equal(resolvePerson("ali raza", contacts).phone, "923001110003");
  // Never a substring of another word.
  assert.equal(resolvePerson("tali", contacts).phone, "");
  assert.equal(resolvePerson("arh", contacts).phone, "");
  const ali = resolvePerson("ali", contacts);
  assert.equal(ali.phone, "");
  assert.deepEqual(ali.choices, ["Ali Khan", "Ali Raza"]);
  const ask = plan("call ali", new Date(), { contacts, phoneCalls: false });
  assert.equal(ask.type, "say");
  assert.match(ask.say, /More than one contact matches "ali": Ali Khan, Ali Raza\. Say the full name\./);
  assert.equal(plan('message ali "hi" on whatsapp', new Date(), { contacts }).type, "say");
  assert.equal(plan("open whatsapp chat with ali", new Date(), { contacts }).type, "say");
  // Only Natalia is saved: "Ali" must not reach her.
  const lone = plan("call ali", new Date(), { contacts: [{ name: "Natalia", phone: "0300 111 0001" }], phoneCalls: false });
  assert.equal(lone.type, "whatsapp-search");
  assert.equal(lone.who, "ali");
});

test("WhatsApp calls and messages ask first and do nothing on no", async () => {
  const contacts = [{ name: "Ali", phone: "0300 111 2233" }];
  const message = plan('message Arham "Hello" on whatsapp', new Date(), { contacts: [] });
  assert.equal(message.sensitive, true);
  assert.equal(message.prompt, 'Send "Hello" to Arham?');
  const call = plan("call ali on whatsapp", new Date(), { contacts, phoneCalls: true });
  assert.equal(call.sensitive, true);
  assert.equal(call.prompt, "Call Ali?");
  assert.equal(plan("call sara", new Date(), { contacts }).prompt, "Call sara?");
  assert.equal(plan("call 03001112233", new Date(), { contacts: [], phoneCalls: true }).sensitive, true);
  // Opening a chat (nothing sent) does not ask.
  assert.equal(plan("open whatsapp chat with arham", new Date(), { contacts: [] }).sensitive, undefined);
  for (const text of ['message Arham "Hello" on whatsapp', "call ali on whatsapp", "call ali", "call arham", "call 03001112233"]) {
    const prompts = [];
    const result = await run(text, {
      contacts,
      phoneCalls: true,
      confirm: (action) => { prompts.push(action.prompt); return false; },
      searchWhatsapp: () => { throw new Error("nothing may be sent or called after no"); },
      spawn: () => { throw new Error("nothing may be dialed after no"); },
    });
    assert.equal(result.say, "Cancelled.", text);
    assert.equal(prompts.length, 1, text);
  }
  // With no confirm handler at all, nothing is sent.
  const silent = await run('message Arham "Hello" on whatsapp', {
    contacts: [],
    searchWhatsapp: () => { throw new Error("must not send without confirm"); },
  });
  assert.equal(silent.say, "Cancelled.");
});

test("WhatsApp automation results explain ambiguous and mismatched chats", () => {
  const { whatsappResult } = require("./registry.cjs");
  assert.equal(whatsappResult(8, "Ali", { text: "hi" }), "More than one chat matches 'Ali' — say the full name.");
  assert.match(whatsappResult(9, "Ali", { text: "hi" }), /not named Ali, so nothing was sent/);
  assert.match(whatsappResult(9, "Ali", { call: true }), /nothing was called/);
  assert.equal(whatsappResult(0, "Ali", { text: "hi" }), 'Sent "hi" to Ali on WhatsApp.');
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
    confirm: () => true,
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
    confirm: (action) => action.prompt === 'Send "Hello" to Arham?',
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
