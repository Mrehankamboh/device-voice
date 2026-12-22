import assert from "node:assert/strict";
import { test } from "node:test";
import { executeTurn } from "./turn.js";
import { parseAppName, assertWebUrl, chooseClick, isKnownSite, NeedsConfirm, resolveShortcut, type UiNode } from "./windows/policy.js";
import { runWindowsTool, type WindowsIo } from "./windows/actions.js";
import type { PhoneClient } from "./phone/actions.js";

const saveNode: UiNode = {
  name: "Save",
  controlType: "Button",
  bounds: { left: 0, top: 0, right: 20, bottom: 40 },
  center: { x: 10, y: 20 },
  password: false,
  sensitive: false,
};

test("open_app rejects a raw command line", () => {
  assert.throws(() => parseAppName("cmd.exe /c calc"));
  assert.throws(() => parseAppName("C:\\Windows\\System32\\notepad.exe"));
  assert.equal(parseAppName("Notepad"), "Notepad");
});

test("open_url rejects non-http schemes", () => {
  assert.throws(() => assertWebUrl("file:///C:/Windows/system32"));
  assert.throws(() => assertWebUrl("javascript:alert(1)"));
  assert.equal(assertWebUrl("https://example.com/a"), "https://example.com/a");
});

test("type_text on a password control does not type", async () => {
  const calls: string[] = [];
  await assert.rejects(() =>
    runWindowsTool("type_text", { text: "secret" }, io({ calls, focused: async () => ({ isPassword: true }) })),
  );
  assert.equal(calls.includes("type"), false);
});

test("a fake tool name performs no helper call", async () => {
  const calls: string[] = [];
  const result = await executeTurn({
    userText: "format the disk",
    modelMessage: { tool_calls: [{ function: { name: "format_disk", arguments: "{}" } }] },
    windows: io({ calls }),
    phone: phone(),
  });
  assert.equal(result.spoken, "I can't do that.");
  assert.equal(calls.length, 0);
});

test("click_text uses the node center from ui_dump", async () => {
  const calls: string[] = [];
  const point = chooseClick([saveNode], "Save");
  assert.deepEqual(point, { x: 10, y: 20 });
  await runWindowsTool("click_text", { text: "Save", x: 999, y: 999 }, io({ calls, nodes: [saveNode] }));
  assert.equal(calls.includes("click:10,20"), true);
  assert.equal(calls.includes("click:999,999"), false);
});

test("click_text with no matching control fails instead of clicking model coordinates", async () => {
  const calls: string[] = [];
  assert.throws(() => chooseClick([], "Save"), /control not found/);
  const password: UiNode = { ...saveNode, name: "Password", password: true, sensitive: true };
  assert.throws(() => chooseClick([password], "Password"), /control not found/);
  await assert.rejects(() => runWindowsTool("click_text", { text: "Pay now", x: 5, y: 6 }, io({ calls, nodes: [saveNode] })), /control not found/);
  assert.equal(calls.some((call) => call.startsWith("click:")), false);
});

test("open_app refuses shells, admin tools, and uninstallers", async () => {
  for (const name of [
    "Command Prompt",
    "cmd",
    "Windows PowerShell",
    "Windows PowerShell (x86)",
    "pwsh",
    "Windows Terminal",
    "terminal",
    "Run",
    "Registry Editor",
    "regedit",
    "Task Scheduler",
    "Computer Management",
    "Services",
    "mmc",
    "Group Policy",
    "Windows Script Host",
    "wscript",
    "cscript",
    "bash",
    "Git Bash",
    "wsl",
    "Ubuntu",
    "Developer Command Prompt for VS 2022",
    "Uninstall Node.js",
  ]) {
    assert.throws(() => parseAppName(name), /refused/, name);
  }
  for (const name of ["Notepad", "Calculator", "Settings", "Google Chrome", "File Explorer", "Spotify", "Runtime Broker"]) {
    assert.equal(parseAppName(name), name);
  }
  const shortcuts = [
    { name: "Command Prompt", lnkPath: "C:\\Start\\Command Prompt.lnk" },
    { name: "Uninstall IDM", lnkPath: "C:\\Start\\Uninstall IDM.lnk" },
    { name: "IDM", lnkPath: "C:\\Start\\IDM.lnk" },
  ];
  assert.throws(() => resolveShortcut(shortcuts, "prompt"), /app not found/);
  assert.equal(resolveShortcut(shortcuts, "IDM").name, "IDM");
  const calls: string[] = [];
  const result = await executeTurn({
    userText: "open powershell",
    modelMessage: { tool_calls: [{ function: { name: "open_app", arguments: JSON.stringify({ name: "Windows PowerShell" }) } }] },
    windows: io({ calls }),
    phone: phone(),
  });
  assert.equal(result.spoken, "I didn't catch a safe action.");
  assert.equal(calls.length, 0);
});

test("open_url refuses IP addresses and local names, and asks before an unlisted site", async () => {
  for (const url of [
    "http://10.0.0.1/",
    "http://172.16.5.4/",
    "http://192.168.1.1/admin",
    "http://127.0.0.1:8080/",
    "http://169.254.169.254/latest",
    "http://[::1]/",
    "http://[fc00::1]/",
    "http://8.8.8.8/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://localhost:3000/",
    "http://router.local/",
    "http://intranet/",
  ]) {
    assert.throws(() => assertWebUrl(url), /refused/, url);
  }
  assert.equal(isKnownSite("https://www.youtube.com/watch?v=x"), true);
  assert.equal(isKnownSite("https://maps.google.com"), true);
  assert.equal(isKnownSite("https://evil.example/"), false);
  const calls: string[] = [];
  const known = await runWindowsTool("open_url", { url: "https://mail.google.com" }, io({ calls }));
  assert.equal(known.spoken, "Opened the link.");
  assert.deepEqual(calls, ["url"]);
  const unknown: string[] = [];
  await assert.rejects(
    () => runWindowsTool("open_url", { url: "https://example.com/page" }, io({ calls: unknown })),
    (error: unknown) => error instanceof NeedsConfirm && error.url === "https://example.com/page" && /example\.com/.test(error.prompt),
  );
  assert.deepEqual(unknown, []);
});

function io(opts: { calls: string[]; nodes?: UiNode[]; focused?: WindowsIo["focused"] }): WindowsIo {
  return {
    shortcuts: async () => {
      opts.calls.push("shortcuts");
      return [{ name: "Notepad", lnkPath: "C:\\Start\\Notepad.lnk" }];
    },
    listWindows: async () => [],
    uiDump: async () => opts.nodes ?? [],
    focused: opts.focused ?? (async () => ({ isPassword: false })),
    openShortcut: async () => {
      opts.calls.push("open");
    },
    openKnown: async () => {
      opts.calls.push("known");
    },
    openUrl: async () => {
      opts.calls.push("url");
    },
    click: async (x, y) => {
      opts.calls.push(`click:${x},${y}`);
    },
    typeText: async () => {
      opts.calls.push("type");
    },
    key: async () => undefined,
    volume: async () => undefined,
  };
}

function phone(): PhoneClient {
  return {
    status: async () => ({ connected: true }),
    captureScreen: async () => ({ locked: false }),
    dumpUi: async () => ({ nodes: [] }),
    openApp: async () => ({}),
    openUrl: async () => undefined,
    tapText: async () => undefined,
    typeText: async () => undefined,
    sendKey: async () => undefined,
    foregroundApp: async () => ({ packageName: null }),
  };
}
