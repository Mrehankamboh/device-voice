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

export function lanAddress(): string | null {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      const family = entry.family as string | number;
      if ((family === "IPv4" || family === 4) && !entry.internal) return entry.address;
    }
  }
  return null;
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
  await runCert({ dns: bound, pfx: pfxPath, cer: cerPath, password });
  const fingerprint = new X509Certificate(await fs.readFile(cerPath)).fingerprint256;
  const server = https.createServer({ pfx: await fs.readFile(pfxPath), passphrase: password }, handler);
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
    close: () => new Promise((resolve) => server.close(() => resolve())),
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
