import {
  annotateNode,
  assertTypeable,
  assertWebUrl,
  chooseClick,
  isKnownSite,
  knownExe,
  NeedsConfirm,
  parseAppName,
  parseVolume,
  resolveShortcut,
  visibleNodes,
  type Shortcut,
  type UiNode,
  type WindowsKey,
} from "./policy.js";

export type WindowsIo = {
  shortcuts: () => Promise<Shortcut[]>;
  listWindows: () => Promise<{ title: string }[]>;
  uiDump: () => Promise<UiNode[]>;
  focused: () => Promise<{ isPassword: boolean } | null>;
  openShortcut: (lnkPath: string) => Promise<void>;
  openKnown: (exe: "notepad.exe" | "calc.exe" | "explorer.exe" | "ms-settings:") => Promise<void>;
  openUrl: (url: string) => Promise<void>;
  click: (x: number, y: number) => Promise<void>;
  typeText: (text: string) => Promise<void>;
  key: (key: WindowsKey) => Promise<void>;
  volume: (steps: number) => Promise<void>;
  dial?: (phone: string) => Promise<void>;
  focusWindow?: (title: "YouTube" | "WhatsApp") => Promise<void>;
  whatsappSearch?: (name: string) => Promise<void>;
};

export async function runWindowsTool(
  name: string,
  args: Record<string, unknown>,
  io: WindowsIo,
): Promise<{ spoken: string }> {
  if (name === "list_windows") {
    const windows = await io.listWindows();
    const titles = windows.map((item) => item.title).filter(Boolean).slice(0, 8);
    return { spoken: titles.length ? `Open windows: ${titles.join(", ")}.` : "No titled windows are open." };
  }
  if (name === "ui_dump") {
    const nodes = visibleNodes(await io.uiDump());
    const labels = nodes.map((node) => node.name).filter(Boolean).slice(0, 8);
    return { spoken: labels.length ? `I can see ${labels.join(", ")}.` : "I don't see any named controls." };
  }
  if (name === "open_app") {
    const query = parseAppName(String(args.name ?? ""));
    try {
      const shortcut = resolveShortcut(await io.shortcuts(), query);
      await io.openShortcut(shortcut.lnkPath);
      return { spoken: `Opened ${shortcut.name}.` };
    } catch (error) {
      const known = knownExe(query);
      if (!known) throw error;
      await io.openKnown(known);
      return { spoken: `Opened ${query}.` };
    }
  }
  if (name === "open_url") {
    const url = assertWebUrl(String(args.url ?? ""));
    if (!isKnownSite(url)) {
      throw new NeedsConfirm(`Open ${new URL(url).hostname}? That site isn't on the usual list. Say yes to open it.`, url);
    }
    await io.openUrl(url);
    return { spoken: "Opened the link." };
  }
  if (name === "click_text") {
    const text = String(args.text ?? "").trim();
    if (!text || text.length > 200) throw new Error("click text");
    const before = await io.uiDump();
    const point = chooseClick(
      before.map((node) => annotateNode(node)),
      text,
    );
    await io.click(point.x, point.y);
    await io.uiDump();
    return { spoken: `Clicked ${text}.` };
  }
  if (name === "type_text") {
    const text = String(args.text ?? "");
    if (!text || text.length > 2000) throw new Error("type text");
    await io.uiDump();
    assertTypeable(await io.focused());
    await io.typeText(text);
    await io.uiDump();
    return { spoken: "Typed into the focused field." };
  }
  if (name === "key") {
    const key = args.key;
    if (key !== "enter" && key !== "escape" && key !== "tab") throw new Error("key");
    await io.key(key);
    return { spoken: `Pressed ${key}.` };
  }
  if (name === "volume") {
    const steps = parseVolume(Number(args.steps));
    await io.volume(steps);
    if (steps === 0) return { spoken: "Left the volume where it is." };
    return { spoken: steps > 0 ? "Turned the volume up." : "Turned the volume down." };
  }
  throw new Error("unknown tool");
}
