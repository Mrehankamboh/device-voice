import { requireOptionalNativeModule } from "expo-modules-core";

export interface VoiceNative {
  startForeground(message: string): void;
  stopForeground(): void;
  wakeModelInstalled(): boolean;
  stopRecording(): void;
  requestPermission(): Promise<boolean>;
  recordWav(maxMs: number, appActive: boolean): Promise<string>;
}

export function nativeCapture(): VoiceNative | null {
  return requireOptionalNativeModule<VoiceNative>("VoiceCapture");
}
