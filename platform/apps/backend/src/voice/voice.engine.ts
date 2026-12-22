import { randomUUID } from "crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { access } from "fs/promises";

export interface VoiceBinaries {
  whisperBin?: string;
  whisperModel?: string;
  piperBin?: string;
  piperModel?: string;
}

/** whisper.cpp on a slow CPU with the base model can take a while for 30 s of audio. */
export const WHISPER_TIMEOUT_MS = 120_000;
/** Piper is fast; a minute covers the longest saved reply (4000 characters). */
export const PIPER_TIMEOUT_MS = 60_000;

export class ProcessTimeoutError extends Error {
  constructor(public readonly ms: number) {
    super(`The local program did not finish within ${Math.round(ms / 1000)} seconds and was stopped.`);
    this.name = "ProcessTimeoutError";
  }
}

export function voiceAvailability(binaries: VoiceBinaries, present: (path: string) => boolean) {
  const whisper = Boolean(binaries.whisperBin && binaries.whisperModel && present(binaries.whisperBin) && present(binaries.whisperModel));
  const piper = Boolean(binaries.piperBin && binaries.piperModel && present(binaries.piperBin) && present(binaries.piperModel));
  return { whisper, piper };
}

export function whisperArgs(model: string, file: string, language: string): string[] {
  const args = ["-m", model, "-f", file, "--no-timestamps"];
  args.push("-l", language === "auto" ? "auto" : language);
  return args;
}

export type JobKind = "speak" | "transcribe";

/**
 * Running voice jobs, one entry per job.
 * "Stop talking" (interrupt) only stops speech playback; a transcription in progress is left alone.
 * A job removes only itself when it ends, so it can never stop a newer job.
 */
export class PlaybackRegistry {
  private jobs = new Map<string, { owner: string; kind: JobKind; kill: () => void }>();

  /** Starts tracking a job and returns its id. A new reply replaces speech that is still playing for the same owner. */
  track(owner: string, job: { kill: () => void }, kind: JobKind = "speak"): string {
    if (kind === "speak") this.interrupt(owner);
    const id = randomUUID();
    this.jobs.set(id, { owner, kind, kill: () => job.kill() });
    return id;
  }

  /** Stops every speech job for this owner. Returns true when something was stopped. */
  interrupt(owner: string): boolean {
    let stopped = false;
    for (const [id, job] of this.jobs) {
      if (job.owner !== owner || job.kind !== "speak") continue;
      try {
        job.kill();
      } catch {
        // The process already ended.
      }
      this.jobs.delete(id);
      stopped = true;
    }
    return stopped;
  }

  /** Forgets a finished job without killing anything. */
  release(id: string): void {
    this.jobs.delete(id);
  }

  size(owner?: string): number {
    if (!owner) return this.jobs.size;
    return [...this.jobs.values()].filter((job) => job.owner === owner).length;
  }
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Runs a local program. When timeoutMs passes, the program is killed and done rejects with ProcessTimeoutError. */
export function startProcess(bin: string, args: string[], input?: string, timeoutMs = 0): {
  child: ChildProcessWithoutNullStreams;
  done: Promise<{ code: number; stdout: string; stderr: string }>;
} {
  const child = spawn(bin, args, { windowsHide: true });
  const done = new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = timeoutMs > 0
      ? setTimeout(() => {
        timedOut = true;
        child.kill();
      }, timeoutMs)
      : null;
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (timedOut) reject(new ProcessTimeoutError(timeoutMs));
      else resolve({ code: code ?? 1, stdout, stderr });
    });
  });
  child.stdin.on("error", () => undefined);
  child.stdin.end(input ?? "");
  return { child, done };
}
