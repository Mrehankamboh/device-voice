import type { WindowsIo } from "./actions.js";
import { annotateNode, type Shortcut, type UiNode } from "./policy.js";
import { runWindowsHelper } from "./helper.js";

type HelperNode = {
  name?: string;
  controlType?: string;
  bounds?: { left: number; top: number; right: number; bottom: number };
  center?: { x: number; y: number };
  password?: boolean;
  sensitive?: boolean;
};

function asArray<T>(value: T | T[] | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function asNode(raw: HelperNode): UiNode {
  const bounds = raw.bounds ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const center = raw.center ?? {
    x: Math.round((bounds.left + bounds.right) / 2),
    y: Math.round((bounds.top + bounds.bottom) / 2),
  };
  return annotateNode({
    name: String(raw.name ?? ""),
    controlType: String(raw.controlType ?? ""),
    bounds,
    center,
    password: raw.password === true,
    sensitive: raw.sensitive === true,
  });
}

export function powershellWindowsIo(): WindowsIo {
  return {
    async shortcuts() {
      const result = (await runWindowsHelper({ cmd: "list_shortcuts" })) as { shortcuts?: Shortcut | Shortcut[] };
      return asArray(result.shortcuts).map((item) => ({ name: String(item.name), lnkPath: String(item.lnkPath) }));
    },
    async listWindows() {
      const result = (await runWindowsHelper({ cmd: "list_windows" })) as { windows?: { title?: string } | { title?: string }[] };
      return asArray(result.windows).map((item) => ({ title: String(item.title ?? "") }));
    },
    async uiDump() {
      const result = (await runWindowsHelper({ cmd: "ui_dump" })) as { nodes?: HelperNode | HelperNode[] };
      return asArray(result.nodes).map(asNode);
    },
    async focused() {
      const result = (await runWindowsHelper({ cmd: "focused" })) as { isPassword?: boolean; found?: boolean };
      if (result.found === false) return null;
      return { isPassword: result.isPassword === true };
    },
    async openShortcut(lnkPath: string) {
      await runWindowsHelper({ cmd: "open_shortcut", lnkPath });
    },
    async openKnown(exe) {
      await runWindowsHelper({ cmd: "open_known", exe });
    },
    async openUrl(url: string) {
      await runWindowsHelper({ cmd: "open_url", url });
    },
    async click(x: number, y: number) {
      await runWindowsHelper({ cmd: "click", x, y });
    },
    async typeText(text: string) {
      const result = (await runWindowsHelper({ cmd: "type_text", text })) as { ok?: boolean; error?: string };
      if (result.ok === false) throw new Error(result.error || "type failed");
    },
    async key(key) {
      await runWindowsHelper({ cmd: "key", key });
    },
    async volume(steps: number) {
      await runWindowsHelper({ cmd: "volume", steps });
    },
    async dial(phone: string) {
      await runWindowsHelper({ cmd: "dial", phone });
    },
    async focusWindow(title: "YouTube" | "WhatsApp") {
      await runWindowsHelper({ cmd: "focus_window", title });
    },
    async whatsappSearch(name: string) {
      await runWindowsHelper({ cmd: "whatsapp_search", name }, 45_000);
    },
  };
}
