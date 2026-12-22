import { requireOptionalNativeModule } from "expo-modules-core";

export interface VoiceNative {
  /** Returns false when Android refuses the microphone service (no permission, or the app is in the background). */
  startForeground(message: string): boolean;
  stopForeground(): void;
  wakeModelInstalled(): boolean;
  stopRecording(): void;
  /** Deletes a file returned by recordWav. Older native builds may not have it. */
  deleteRecording?(path: string): boolean;
  requestPermission(): Promise<boolean>;
  recordWav(maxMs: number, appActive: boolean): Promise<string>;
}

export function nativeCapture(): VoiceNative | null {
  return requireOptionalNativeModule<VoiceNative>("VoiceCapture");
}
