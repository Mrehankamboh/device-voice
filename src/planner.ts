import * as z from "zod";
import { PolicyError, WINDOWS_KEYS, assertWebUrl, parseAppName, parseVolume } from "./windows/policy.js";

export type DeviceName = "pc" | "phone";

export type PlannerMessage = {
  content?: string | null;
  tool_calls?: { function: { name: string; arguments: string } }[];
};

export type Plan =
  | { kind: "text"; text: string }
  | { kind: "refuse"; reason: string }
  | { kind: "tool"; name: string; args: Record<string, unknown> };

const PC_TOOLS = new Set(["list_windows", "ui_dump", "open_app", "open_url", "click_text", "type_text", "key", "volume"]);
const PHONE_TOOLS = new Set(["open_app", "open_url", "tap_text", "type_text", "key", "ui_dump", "screenshot", "foreground_app"]);

const loose = {
  list_windows: z.object({}).strict(),
  ui_dump: z.object({}).strict(),
  screenshot: z.object({}).strict(),
  foreground_app: z.object({}).strict(),
  open_app: z.object({ name: z.string() }).strict(),
  open_url: z.object({ url: z.string() }).strict(),
  click_text: z.object({ text: z.string(), x: z.number().optional(), y: z.number().optional() }).strict(),
  tap_text: z.object({ text: z.string() }).strict(),
  type_text: z.object({ text: z.string() }).strict(),
  key: z.object({ key: z.string() }).strict(),
  volume: z.object({ steps: z.number().int() }).strict(),
};

export function requestedDevice(text: string): DeviceName {
  if (/\b(phone|mobile|android)\b/i.test(text) || /فون|موبائل|موبایل/.test(text)) return "phone";
  return "pc";
}

function checkArgs(device: DeviceName, name: string, args: Record<string, unknown>): void {
  if (device === "pc" && name === "open_app") parseAppName(String(args.name ?? ""));
  if (device === "phone" && name === "open_app") parseAppName(String(args.name ?? ""));
  if (name === "open_url") assertWebUrl(String(args.url ?? ""));
  if (device === "pc" && name === "key" && !WINDOWS_KEYS.includes(args.key as "enter")) {
    throw new PolicyError("key");
  }
  if (device === "phone" && name === "key" && args.key !== "enter" && args.key !== "home" && args.key !== "back") {
    throw new PolicyError("key");
  }
  if (name === "volume") parseVolume(Number(args.steps));
  if ((name === "click_text" || name === "tap_text") && (typeof args.text !== "string" || !args.text.trim() || args.text.length > 200)) {
    throw new PolicyError("text");
  }
  if (name === "type_text" && (typeof args.text !== "string" || !args.text || args.text.length > 2000)) {
    throw new PolicyError("text");
  }
}

export function parsePlannerMessage(message: PlannerMessage, device: DeviceName): Plan {
  const calls = message.tool_calls ?? [];
  if (calls.length === 0) return { kind: "text", text: message.content ?? "" };
  if (calls.length !== 1) return { kind: "refuse", reason: "one tool" };
  const call = calls[0]?.function;
  if (!call?.name) return { kind: "refuse", reason: "unknown" };
  const allow = device === "pc" ? PC_TOOLS : PHONE_TOOLS;
  if (!allow.has(call.name)) return { kind: "refuse", reason: "unknown" };
  let args: Record<string, unknown>;
  try {
    const parsed = JSON.parse(call.arguments || "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { kind: "refuse", reason: "args" };
    args = parsed as Record<string, unknown>;
  } catch {
    return { kind: "refuse", reason: "args" };
  }
  const schema = loose[call.name as keyof typeof loose];
  if (!schema || !schema.safeParse(args).success) return { kind: "refuse", reason: "invalid" };
  try {
    checkArgs(device, call.name, args);
  } catch {
    return { kind: "refuse", reason: "invalid" };
  }
  return { kind: "tool", name: call.name, args };
}

export function toolDefinitions(device: DeviceName): unknown[] {
  const shared = [
    { name: "open_app", description: "Open an installed app by its Start menu or launcher name.", parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
    { name: "open_url", description: "Open an http or https URL.", parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
    { name: "type_text", description: "Type into the focused non-password field.", parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  ];
  const pc = [
    ...shared,
    { name: "list_windows", description: "List open window titles.", parameters: { type: "object", properties: {} } },
    { name: "ui_dump", description: "List named controls on the current window, skipping password fields.", parameters: { type: "object", properties: {} } },
    { name: "click_text", description: "Click a control by its visible name.", parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
    { name: "key", description: "Press enter, escape, or tab.", parameters: { type: "object", properties: { key: { type: "string", enum: ["enter", "escape", "tab"] } }, required: ["key"] } },
    { name: "volume", description: "Change volume by an integer from -10 to 10 steps.", parameters: { type: "object", properties: { steps: { type: "integer" } }, required: ["steps"] } },
  ];
  const phone = [
    ...shared,
    { name: "tap_text", description: "Tap a visible label on the phone.", parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
    { name: "key", description: "Press enter, home, or back on the phone.", parameters: { type: "object", properties: { key: { type: "string", enum: ["enter", "home", "back"] } }, required: ["key"] } },
    { name: "ui_dump", description: "Read the phone screen labels.", parameters: { type: "object", properties: {} } },
    { name: "screenshot", description: "Capture the phone screen and report if it is locked.", parameters: { type: "object", properties: {} } },
    { name: "foreground_app", description: "Read the phone's current app.", parameters: { type: "object", properties: {} } },
  ];
  return (device === "pc" ? pc : phone).map((tool) => ({ type: "function", function: tool }));
}
