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

type TranscribeChild = {
  stdout: NodeJS.ReadableStream & { setEncoding: (encoding: BufferEncoding) => unknown };
  stderr: NodeJS.ReadableStream & { setEncoding: (encoding: BufferEncoding) => unknown };
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "exit", listener: (code: number | null) => void): unknown;
  kill: () => unknown;
};

export const TRANSCRIBE_TIMEOUT_MS = 30_000;

export function transcribeWav(
  wavPath: string,
  timeoutMs = TRANSCRIBE_TIMEOUT_MS,
  spawnImpl: (args: string[]) => TranscribeChild = (args) =>
    spawn("powershell.exe", args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }),
): Promise<{ text: string } | { error: "recognizer_unavailable" }> {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(powershellArgs(TRANSCRIBE_SCRIPT, [wavPath]));
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      child.kill();
      reject(new Error("transcribe timeout"));
    }, timeoutMs);
    const finish = <T,>(fn: (value: T) => void, value: T) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      fn(value);
    };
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
    child.on("error", (error) => finish(reject, error));
    child.on("exit", (code) => {
      if (code === 3 || code === 2) {
        finish(resolve, { error: "recognizer_unavailable" as const });
        return;
      }
      if (code !== 0) {
        finish(reject, new Error(stderr.trim() || "transcribe failed"));
        return;
      }
      finish(resolve, { text: stdout.trim() });
    });
  });
}
