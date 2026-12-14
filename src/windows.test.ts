import assert from "node:assert/strict";
import { test } from "node:test";
import { executeTurn } from "./turn.js";
import { parseAppName, assertWebUrl, chooseClick, type UiNode } from "./windows/policy.js";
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
  const point = chooseClick([saveNode], "Save", { x: 999, y: 999 });
  assert.deepEqual(point, { x: 10, y: 20 });
  assert.deepEqual(chooseClick([], "Save", { x: 5, y: 6 }), { x: 5, y: 6 });
  await runWindowsTool("click_text", { text: "Save", x: 999, y: 999 }, io({ calls, nodes: [saveNode] }));
  assert.equal(calls.includes("click:10,20"), true);
  assert.equal(calls.includes("click:999,999"), false);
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
