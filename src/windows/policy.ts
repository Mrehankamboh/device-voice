export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyError";
  }
}

// Asked for before a step runs: the server holds the action until the user says yes.
export class NeedsConfirm extends Error {
  constructor(
    readonly prompt: string,
    readonly url: string,
  ) {
    super("needs confirmation");
    this.name = "NeedsConfirm";
  }
}

// Shells, script hosts, and admin consoles. Mirrored in scripts/windows-tools.ps1 (Test-BlockedName).
const BLOCKED_APPS: RegExp[] = [
  /\bcommand prompt\b/,
  /\bcmd\b/,
  /\bpowershell\b/,
  /\bpwsh\b/,
  /\bterminal\b/,
  /^run$/,
  /\bregistry editor\b/,
  /\bregedit\b/,
  /\bregedt32\b/,
  /\btask scheduler\b/,
  /\bcomputer management\b/,
  /\bservices\b/,
  /\bmmc\b/,
  /\bgroup policy\b/,
  /\blocal security policy\b/,
  /\bwindows script host\b/,
  /\bwscript\b/,
  /\bcscript\b/,
  /\bbash\b/,
  /\bwsl\b/,
  /\bubuntu\b/,
  /\bdebian\b/,
  /\bkali\b/,
  /\bwindows tools\b/,
  /\badministrative tools\b/,
  /\bsystem configuration\b/,
  /\bmsconfig\b/,
  /^uninstall/,
];

export function normalizeAppName(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isBlockedApp(name: string): boolean {
  const key = normalizeAppName(name);
  return BLOCKED_APPS.some((pattern) => pattern.test(key));
}

export function parseAppName(input: string): string {
  const name = input.trim();
  if (name.length < 1 || name.length > 80) throw new PolicyError("app name length");
  if (/[\\/]/.test(name)) throw new PolicyError("app name must be a Start menu name");
  if (/[&|<>^%\r\n]/.test(name)) throw new PolicyError("app name must be a Start menu name");
  if (/\bcmd(\.exe)?\b/i.test(name)) throw new PolicyError("command line refused");
  if (/\s\/[a-z]/i.test(name)) throw new PolicyError("command line refused");
  if (isBlockedApp(name)) throw new PolicyError("app refused");
  return name;
}

// Sites from the README and the local site map. They open without a question.
const KNOWN_SITES = [
  "google.com",
  "www.google.com",
  "maps.google.com",
  "mail.google.com",
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "open.spotify.com",
  "web.whatsapp.com",
  "wa.me",
  "duckduckgo.com",
  "en.wikipedia.org",
  "wttr.in",
];

function isIpHost(host: string): boolean {
  return host.startsWith("[") || host.includes(":") || /^\d+(?:\.\d+){3}$/.test(host);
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
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // WHATWG URL already turns 0x7f.1, 2130706433, and similar into dotted IPv4, so one check covers them.
  if (isIpHost(host)) throw new PolicyError("ip address refused");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || !host.includes(".")) {
    throw new PolicyError("local address refused");
  }
  return url.toString();
}

export function isKnownSite(raw: string): boolean {
  try {
    const url = new URL(raw);
    return KNOWN_SITES.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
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

// Clicks only a named, non-sensitive control from ui_dump. There is no coordinate fallback:
// a point from the model could land on a password field or another control the filter skipped.
export function chooseClick(nodes: UiNode[], text: string): { x: number; y: number } {
  const query = text.trim().toLowerCase();
  if (!query) throw new PolicyError("control not found");
  const matches = visibleNodes(nodes).filter((node) => node.name.toLowerCase().includes(query));
  if (matches.length > 0) return matches[0].center;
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
  const allowed = shortcuts.filter((item) => !isBlockedApp(item.name));
  const exact = allowed.filter((item) => item.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) throw new PolicyError("ambiguous app");
  const partial = allowed.filter((item) => item.name.toLowerCase().includes(q));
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
