import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadEnvFile, readConfig } from "./config.js";
import { LOOPBACK_HOST, assertLoopback } from "./host.js";
import { lanAddress, listenForPhone } from "./pair/lan.js";
import type { RequestListener } from "node:http";
import { createAdbPhone } from "./phone/adb-client.js";
import type { PhoneClient } from "./phone/actions.js";
import { createRuntime } from "./server.js";
import { powershellWindowsIo } from "./windows/psio.js";

loadEnvFile();
const config = readConfig();
assertLoopback(LOOPBACK_HOST);

let phoneClient: Promise<PhoneClient> | null = null;
function adbPhone(): Promise<PhoneClient> {
  phoneClient ??= createAdbPhone();
  return phoneClient;
}

let phoneHandler: RequestListener = (_req, res) => {
  res.statusCode = 503;
  res.end();
};
let lanPromise: ReturnType<typeof listenForPhone> | null = null;

const runtime = createRuntime({
  config,
  windows: powershellWindowsIo(),
  phone: {
    status: () => adbPhone().then((phone) => phone.status()),
    captureScreen: () => adbPhone().then((phone) => phone.captureScreen()),
    dumpUi: () => adbPhone().then((phone) => phone.dumpUi()),
    openApp: (name) => adbPhone().then((phone) => phone.openApp(name)),
    openUrl: (url) => adbPhone().then((phone) => phone.openUrl(url)),
    tapText: (text) => adbPhone().then((phone) => phone.tapText(text)),
    typeText: (text) => adbPhone().then((phone) => phone.typeText(text)),
    sendKey: (key) => adbPhone().then((phone) => phone.sendKey(key)),
    foregroundApp: () => adbPhone().then((phone) => phone.foregroundApp()),
  },
  startLan: () => {
    const host = lanAddress();
    if (!host) return Promise.reject(new Error("no LAN address"));
    const started = (lanPromise ??= listenForPhone(host, (req, res) => phoneHandler(req, res)));
    started.catch(() => {
      if (lanPromise === started) lanPromise = null;
    });
    return started;
  },
  stopLan: async () => {
    const current = lanPromise;
    lanPromise = null;
    if (!current) return;
    const lan = await current.catch(() => null);
    await lan?.close();
  },
});
phoneHandler = runtime.phone;

const server = http.createServer(runtime.ui);
server.listen(0, LOOPBACK_HOST, () => {
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const url = `http://${LOOPBACK_HOST}:${port}/`;
  console.log(url);
  if (process.env.DEVICE_VOICE_NO_OPEN === "1") return;
  const edge = edgePath();
  if (!edge) return;
  const child = spawn(edge, [`--app=${url}`], { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
});

function edgePath(): string | null {
  const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].filter((root): root is string => Boolean(root));
  for (const root of roots) {
    const candidate = path.join(root, "Microsoft", "Edge", "Application", "msedge.exe");
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}
