import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { powershellArgs } from "../speech.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const WINDOWS_SCRIPT = path.join(ROOT, "scripts", "windows-tools.ps1");

export function runWindowsHelper(payload: unknown, timeoutMs = 20_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", powershellArgs(WINDOWS_SCRIPT), {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("windows helper timeout"));
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(stderr.trim() || "windows helper failed"));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim() || "{}"));
      } catch {
        reject(new Error("windows helper returned invalid JSON"));
      }
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}
