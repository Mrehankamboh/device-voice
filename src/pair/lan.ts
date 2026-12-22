import http from "node:http";
import https from "node:https";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes, X509Certificate } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assertLanBind } from "./store.js";
import { powershellArgs } from "../speech.js";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/make-cert.ps1");

const VIRTUAL_ADAPTER = /vethernet|wsl|virtualbox|vbox|vmware|hyper-v|docker|loopback|tailscale|zerotier|vpn|\btap\b|\btun\b/i;

type Interfaces = Record<string, Array<{ address: string; family: string | number; internal: boolean }> | undefined>;

// Pick the Wi-Fi/Ethernet address the phone can reach: a 192.168.x or 10.x address on a real adapter,
// not a Hyper-V, WSL, VirtualBox, VMware, or VPN adapter. Falls back to the first external IPv4.
export function lanAddress(interfaces: Interfaces = os.networkInterfaces() as Interfaces): string | null {
  const found: Array<{ name: string; address: string }> = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      const family = entry.family as string | number;
      if ((family === "IPv4" || family === 4) && !entry.internal) found.push({ name, address: entry.address });
    }
  }
  const real = found.filter((item) => !VIRTUAL_ADAPTER.test(item.name) && !item.address.startsWith("169.254."));
  return (
    real.find((item) => item.address.startsWith("192.168."))?.address ??
    real.find((item) => item.address.startsWith("10."))?.address ??
    real[0]?.address ??
    found[0]?.address ??
    null
  );
}

export async function listenForPhone(
  host: string,
  handler: http.RequestListener,
): Promise<{ host: string; port: number; fingerprint: string; close: () => Promise<void> }> {
  const bound = assertLanBind(host, true);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "device-voice-"));
  const pfxPath = path.join(dir, "voice.pfx");
  const cerPath = path.join(dir, "voice.cer");
  const password = randomBytes(24).toString("hex");
  let fingerprint: string;
  let pfx: Buffer;
  try {
    await runCert({ dns: bound, pfx: pfxPath, cer: cerPath, password });
    fingerprint = new X509Certificate(await fs.readFile(cerPath)).fingerprint256;
    pfx = await fs.readFile(pfxPath);
  } finally {
    // The key lives in memory from here on. Nothing stays in %TEMP%.
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  const server = https.createServer({ pfx, passphrase: password }, handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, bound, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    host: bound,
    port,
    fingerprint,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

function runCert(payload: { dns: string; pfx: string; cer: string; password: string }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", powershellArgs(SCRIPT), { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || "certificate failed"));
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}
