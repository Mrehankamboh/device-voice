import { assertWebUrl, parseAppName } from "../windows/policy.js";

export type PhoneClient = {
  status: () => Promise<{ connected: boolean }>;
  captureScreen: () => Promise<{ locked: boolean | null }>;
  dumpUi: () => Promise<{ nodes: { text?: string; contentDesc?: string }[] }>;
  openApp: (name: string) => Promise<{ app?: { label?: string } }>;
  openUrl: (url: string) => Promise<unknown>;
  tapText: (text: string) => Promise<unknown>;
  typeText: (text: string) => Promise<unknown>;
  sendKey: (key: "home" | "back" | "enter") => Promise<unknown>;
  foregroundApp: () => Promise<{ packageName: string | null }>;
};

export async function runPhoneTool(
  client: PhoneClient,
  name: string,
  args: Record<string, unknown>,
): Promise<{ spoken: string; tapped: boolean }> {
  const status = await client.status();
  if (!status.connected) return { spoken: "The phone is not connected.", tapped: false };
  const shot = await client.captureScreen();
  if (shot.locked === true) return { spoken: "The phone is locked.", tapped: false };

  if (name === "tap_text" || name === "type_text" || name === "key") await client.dumpUi();

  if (name === "open_app") {
    const query = parseAppName(String(args.name ?? ""));
    const result = await client.openApp(query);
    await client.captureScreen();
    return { spoken: `Opened ${result.app?.label ?? query} on the phone.`, tapped: false };
  }
  if (name === "open_url") {
    const url = assertWebUrl(String(args.url ?? ""));
    await client.openUrl(url);
    await client.captureScreen();
    return { spoken: "Opened the link on the phone.", tapped: false };
  }
  if (name === "tap_text") {
    await client.tapText(String(args.text));
    await client.captureScreen();
    return { spoken: `Tapped ${String(args.text)} on the phone.`, tapped: true };
  }
  if (name === "type_text") {
    await client.typeText(String(args.text));
    await client.captureScreen();
    return { spoken: "Typed on the phone.", tapped: false };
  }
  if (name === "key") {
    const key = args.key;
    if (key !== "enter" && key !== "home" && key !== "back") throw new Error("key");
    await client.sendKey(key);
    await client.captureScreen();
    return { spoken: `Pressed ${key} on the phone.`, tapped: false };
  }
  if (name === "ui_dump") {
    const dumped = await client.dumpUi();
    const labels = dumped.nodes.map((node) => node.text || node.contentDesc || "").filter(Boolean).slice(0, 8);
    return { spoken: labels.length ? `On the phone I see ${labels.join(", ")}.` : "The phone screen has no labels.", tapped: false };
  }
  if (name === "screenshot") {
    return { spoken: "I checked the phone screen.", tapped: false };
  }
  if (name === "foreground_app") {
    const app = await client.foregroundApp();
    await client.captureScreen();
    return { spoken: app.packageName ? `The phone is showing ${app.packageName}.` : "I can't tell which app is open on the phone.", tapped: false };
  }
  throw new Error("unknown phone tool");
}
