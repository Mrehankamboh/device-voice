import { Injectable, ServiceUnavailableException, ForbiddenException } from "@nestjs/common";
import { mkdtemp, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import {
  fileExists,
  PIPER_TIMEOUT_MS,
  PlaybackRegistry,
  ProcessTimeoutError,
  startProcess,
  voiceAvailability,
  WHISPER_TIMEOUT_MS,
  whisperArgs,
} from "./voice.engine";

export type MicState = "granted" | "denied" | "prompt";

const WHISPER_MISSING = "whisper.cpp is not installed on this computer. Set WHISPER_BIN and WHISPER_MODEL. Cloud speech services are not used.";
const PIPER_MISSING = "Piper is not installed for this voice. Set PIPER_BIN and PIPER_MODEL. Cloud speech services are not used.";
export const WHISPER_SLOW = "whisper.cpp took too long to transcribe that audio and was stopped. Try a shorter recording or a smaller model.";
export const PIPER_SLOW = "Piper took too long to speak that reply and was stopped.";

@Injectable()
export class VoiceService {
  readonly playback = new PlaybackRegistry();
  private readonly mics = new Map<string, MicState>();
  whisperTimeoutMs = WHISPER_TIMEOUT_MS;
  piperTimeoutMs = PIPER_TIMEOUT_MS;

  setMic(userId: string, state: MicState) {
    this.mics.set(userId, state);
    return { mic: state };
  }

  interrupt(userId: string) {
    const stopped = this.playback.interrupt(userId);
    return { state: "interrupted", stopped };
  }

  async status(userId: string) {
    const binaries = this.binaries();
    const installed = voiceAvailability(binaries, () => true);
    const whisper = installed.whisper && await fileExists(binaries.whisperBin!) && await fileExists(binaries.whisperModel!);
    const piper = installed.piper && await fileExists(binaries.piperBin!) && await fileExists(binaries.piperModel!);
    return {
      whisper,
      piper,
      mic: this.mics.get(userId) ?? "prompt",
      languages: "Whisper and Piper use the models installed on this computer.",
    };
  }

  async transcribe(userId: string, audio: Buffer, language: string) {
    if (this.mics.get(userId) === "denied") throw new ForbiddenException("Microphone permission is blocked. Allow the microphone on this device.");
    const binaries = this.binaries();
    if (!binaries.whisperBin || !binaries.whisperModel || !(await fileExists(binaries.whisperBin)) || !(await fileExists(binaries.whisperModel))) {
      throw new ServiceUnavailableException(WHISPER_MISSING);
    }
    const lang = language === "auto" || /^[a-z]{2}(-[A-Z]{2})?$/.test(language) ? language : "auto";
    const dir = await mkdtemp(join(tmpdir(), "voice-"));
    const file = join(dir, "speech.wav");
    await writeFile(file, audio);
    const job = startProcess(binaries.whisperBin, whisperArgs(binaries.whisperModel, file, lang), undefined, this.whisperTimeoutMs);
    const jobId = this.playback.track(userId, job.child, "transcribe");
    try {
      const result = await job.done;
      if (result.code !== 0) throw new ServiceUnavailableException("whisper.cpp could not transcribe that audio.");
      return { text: result.stdout.trim(), language: lang };
    } catch (error) {
      if (error instanceof ProcessTimeoutError) throw new ServiceUnavailableException(WHISPER_SLOW);
      throw error;
    } finally {
      this.playback.release(jobId);
      await rm(dir, { recursive: true, force: true });
    }
  }

  async speak(userId: string, text: string) {
    const binaries = this.binaries();
    if (!binaries.piperBin || !binaries.piperModel || !(await fileExists(binaries.piperBin)) || !(await fileExists(binaries.piperModel))) {
      throw new ServiceUnavailableException(PIPER_MISSING);
    }
    const dir = await mkdtemp(join(tmpdir(), "voice-"));
    const file = join(dir, "speech.wav");
    const job = startProcess(binaries.piperBin, ["--model", binaries.piperModel, "--output_file", file], text, this.piperTimeoutMs);
    const jobId = this.playback.track(userId, job.child, "speak");
    try {
      const result = await job.done;
      if (result.code !== 0) throw new ServiceUnavailableException("Piper could not speak that reply.");
      const audio = await readFile(file);
      return audio;
    } catch (error) {
      if (error instanceof ProcessTimeoutError) throw new ServiceUnavailableException(PIPER_SLOW);
      throw error;
    } finally {
      this.playback.release(jobId);
      await rm(dir, { recursive: true, force: true });
    }
  }

  private binaries() {
    return {
      whisperBin: process.env.WHISPER_BIN,
      whisperModel: process.env.WHISPER_MODEL,
      piperBin: process.env.PIPER_BIN,
      piperModel: process.env.PIPER_MODEL,
    };
  }
}
