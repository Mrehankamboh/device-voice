import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { access } from "fs/promises";

export interface VoiceBinaries {
  whisperBin?: string;
  whisperModel?: string;
  piperBin?: string;
  piperModel?: string;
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

export class PlaybackRegistry {
  private jobs = new Map<string, { kill: () => void }>();

  track(id: string, job: { kill: () => void }) {
    this.interrupt(id);
    this.jobs.set(id, job);
  }

  interrupt(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    job.kill();
    this.jobs.delete(id);
    return true;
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

export function startProcess(bin: string, args: string[], input?: string): {
  child: ChildProcessWithoutNullStreams;
  done: Promise<{ code: number; stdout: string; stderr: string }>;
} {
  const child = spawn(bin, args, { windowsHide: true });
  const done = new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
  child.stdin.end(input ?? "");
  return { child, done };
}
