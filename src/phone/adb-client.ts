import { fileURLToPath } from "node:url";
import type { PhoneClient } from "./actions.js";

export const ADB_MODULE_URL = new URL("../../../mobile-control-mcp/src/adb.ts", import.meta.url);

type AdbModule = {
  deviceStatus: () => Promise<{ activeSerial: string | null }>;
  captureScreen: () => Promise<{ locked: boolean | null }>;
  dumpUi: () => Promise<{ nodes: { text?: string; contentDesc?: string }[] }>;
  openApp: (name: string) => Promise<{ app?: { label?: string } }>;
  openUrl: (url: string) => Promise<unknown>;
  tapText: (text: string, index?: number) => Promise<unknown>;
  typeText: (text: string) => Promise<unknown>;
  sendKey: (key: "home" | "back" | "enter") => Promise<unknown>;
  foregroundApp: () => Promise<{ packageName: string | null }>;
};

export function adbModulePath(): string {
  return fileURLToPath(ADB_MODULE_URL);
}

export async function createAdbPhone(): Promise<PhoneClient> {
  const adb = (await import(ADB_MODULE_URL.href)) as AdbModule;
  return {
    async status() {
      const status = await adb.deviceStatus();
      return { connected: Boolean(status.activeSerial) };
    },
    async captureScreen() {
      const shot = await adb.captureScreen();
      return { locked: shot.locked };
    },
    async dumpUi() {
      const dumped = await adb.dumpUi();
      return { nodes: dumped.nodes };
    },
    openApp: (name) => adb.openApp(name),
    openUrl: (url) => adb.openUrl(url),
    tapText: (text) => adb.tapText(text, 0),
    typeText: (text) => adb.typeText(text),
    sendKey: (key) => adb.sendKey(key),
    foregroundApp: () => adb.foregroundApp(),
  };
}
