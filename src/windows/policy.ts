export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyError";
  }
}

export function parseAppName(input: string): string {
  const name = input.trim();
  if (name.length < 1 || name.length > 80) throw new PolicyError("app name length");
  if (/[\\/]/.test(name)) throw new PolicyError("app name must be a Start menu name");
  if (/[&|<>^%\r\n]/.test(name)) throw new PolicyError("app name must be a Start menu name");
  if (/\bcmd(\.exe)?\b/i.test(name)) throw new PolicyError("command line refused");
  if (/\s\/[a-z]/i.test(name)) throw new PolicyError("command line refused");
  return name;
}

export function assertWebUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PolicyError("url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new PolicyError("scheme");
  if (url.username || url.password) throw new PolicyError("credentials");
  if (!url.hostname) throw new PolicyError("url");
  return url.toString();
}

export type UiNode = {
  name: string;
  controlType: string;
  bounds: { left: number; top: number; right: number; bottom: number };
  center: { x: number; y: number };
  password: boolean;
  sensitive: boolean;
};

const SENSITIVE = /password|passcode|credit|card number|\bcvv\b|\bcvc\b/i;

export function annotateNode(node: Omit<UiNode, "sensitive"> & { sensitive?: boolean }): UiNode {
  const sensitive = node.sensitive === true || node.password || SENSITIVE.test(node.name);
  return { ...node, password: node.password, sensitive };
}

export function visibleNodes(nodes: UiNode[]): UiNode[] {
  return nodes.filter((node) => !node.password && !node.sensitive);
}

export function chooseClick(
  nodes: UiNode[],
  text: string,
  modelPoint?: { x: number; y: number },
): { x: number; y: number } {
  const query = text.trim().toLowerCase();
  const matches = visibleNodes(nodes).filter((node) => node.name.toLowerCase().includes(query));
  if (matches.length > 0) return matches[0].center;
  if (
    modelPoint &&
    Number.isInteger(modelPoint.x) &&
    Number.isInteger(modelPoint.y) &&
    modelPoint.x >= 0 &&
    modelPoint.y >= 0 &&
    modelPoint.x <= 20000 &&
    modelPoint.y <= 20000
  ) {
    return modelPoint;
  }
  throw new PolicyError("control not found");
}

export function assertTypeable(focused: { isPassword: boolean } | null): void {
  if (!focused) throw new PolicyError("no focused field");
  if (focused.isPassword) throw new PolicyError("password field");
}

export type Shortcut = { name: string; lnkPath: string };

export function resolveShortcut(shortcuts: Shortcut[], query: string): Shortcut {
  const name = parseAppName(query);
  const q = name.toLowerCase();
  const exact = shortcuts.filter((item) => item.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) throw new PolicyError("ambiguous app");
  const partial = shortcuts.filter((item) => item.name.toLowerCase().includes(q));
  if (partial.length === 1) return partial[0];
  throw new PolicyError(partial.length ? "ambiguous app" : "app not found");
}

export const WINDOWS_KEYS = ["enter", "escape", "tab"] as const;
export type WindowsKey = (typeof WINDOWS_KEYS)[number];

export function knownExe(name: string): "notepad.exe" | "calc.exe" | "explorer.exe" | "ms-settings:" | null {
  const key = name.trim().toLowerCase();
  if (key === "notepad") return "notepad.exe";
  if (key === "calculator") return "calc.exe";
  if (key === "file explorer") return "explorer.exe";
  if (key === "settings") return "ms-settings:";
  return null;
}

export function parseVolume(steps: number): number {
  if (!Number.isInteger(steps) || steps < -10 || steps > 10) {
    throw new PolicyError("volume steps");
  }
  return steps;
}
