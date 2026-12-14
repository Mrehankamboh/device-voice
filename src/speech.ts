import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SPEAK_SCRIPT = path.join(ROOT, "scripts", "speak.ps1");
export const TRANSCRIBE_SCRIPT = path.join(ROOT, "scripts", "transcribe.ps1");

export function powershellArgs(script: string, extra: string[] = []): string[] {
  return ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, ...extra];
}

export type SpeakHandle = {
  stdin: { write: (chunk: string) => void; end: () => void };
  kill: () => void;
};

export function createSpeaker(spawnImpl?: (args: string[]) => SpeakHandle) {
  let current: SpeakHandle | null = null;
  const launch =
    spawnImpl ??
    ((args: string[]) => {
      const child = spawn("powershell.exe", args, {
        windowsHide: true,
        stdio: ["pipe", "ignore", "pipe"],
      });
      return {
        stdin: {
          write(chunk: string) {
            child.stdin?.write(chunk);
          },
          end() {
            child.stdin?.end();
          },
        },
        kill() {
          if (!child.killed) child.kill();
        },
      };
    });
  return {
    speak(text: string) {
      current?.kill();
      const handle = launch(powershellArgs(SPEAK_SCRIPT));
      handle.stdin.write(text);
      handle.stdin.end();
      current = handle;
      return handle;
    },
    stop() {
      current?.kill();
      current = null;
    },
  };
}

export function transcribeWav(wavPath: string): Promise<{ text: string } | { error: "recognizer_unavailable" }> {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", powershellArgs(TRANSCRIBE_SCRIPT, [wavPath]), {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 3 || code === 2) {
        resolve({ error: "recognizer_unavailable" });
        return;
      }
      if (code !== 0) {
        reject(new Error(stderr.trim() || "transcribe failed"));
        return;
      }
      resolve({ text: stdout.trim() });
    });
  });
}
