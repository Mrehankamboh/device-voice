import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { adbModulePath } from "./phone/adb-client.js";
import { runPhoneTool, type PhoneClient } from "./phone/actions.js";
import { executeTurn } from "./turn.js";
import type { WindowsIo } from "./windows/actions.js";

test("phone bridge points at mobile-control-mcp", () => {
  assert.equal(fs.existsSync(adbModulePath()), true);
});

test("a phone tool is not called when the device is the PC", async () => {
  let phoneCalls = 0;
  const windows: string[] = [];
  const result = await executeTurn({
    userText: "open notepad",
    modelMessage: { tool_calls: [{ function: { name: "open_app", arguments: JSON.stringify({ name: "Notepad" }) } }] },
    windows: pcWindows(windows),
    phone: trackingPhone(() => {
      phoneCalls += 1;
    }),
  });
  assert.equal(phoneCalls, 0);
  assert.equal(windows.includes("open"), true);
  assert.match(result.spoken, /Notepad/);
});

test("a locked phone does not receive a tap", async () => {
  const calls: string[] = [];
  const result = await runPhoneTool(trackingPhone((name) => calls.push(name), { locked: true }), "tap_text", { text: "WhatsApp" });
  assert.equal(result.spoken, "The phone is locked.");
  assert.equal(result.tapped, false);
  assert.equal(calls.includes("tap"), false);
  assert.equal(calls.includes("screen"), true);
});

function trackingPhone(onCall: (name: string) => void, opts?: { locked?: boolean }): PhoneClient {
  return {
    status: async () => {
      onCall("status");
      return { connected: true };
    },
    captureScreen: async () => {
      onCall("screen");
      return { locked: opts?.locked ?? false };
    },
    dumpUi: async () => {
      onCall("dump");
      return { nodes: [] };
    },
    openApp: async () => {
      onCall("open");
      return { app: { label: "WhatsApp" } };
    },
    openUrl: async () => {
      onCall("url");
    },
    tapText: async () => {
      onCall("tap");
    },
    typeText: async () => {
      onCall("type");
    },
    sendKey: async () => {
      onCall("key");
    },
    foregroundApp: async () => {
      onCall("foreground");
      return { packageName: null };
    },
  };
}

function pcWindows(calls: string[]): WindowsIo {
  return {
    shortcuts: async () => [{ name: "Notepad", lnkPath: "C:\\Start\\Notepad.lnk" }],
    listWindows: async () => [],
    uiDump: async () => [],
    focused: async () => ({ isPassword: false }),
    openShortcut: async () => {
      calls.push("open");
    },
    openKnown: async () => {
      calls.push("known");
    },
    openUrl: async () => undefined,
    click: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    volume: async () => undefined,
  };
}
