import { PermissionsAndroid, Platform } from "react-native";
import * as Speech from "expo-speech";
import { nativeCapture } from "voice-capture";
import { wavFromPcm } from "./wav";

export async function requestMicrophone(): Promise<"granted" | "denied"> {
  if (Platform.OS === "web") {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      return "granted";
    } catch {
      return "denied";
    }
  }
  if (Platform.OS === "android") {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    return result === PermissionsAndroid.RESULTS.GRANTED ? "granted" : "denied";
  }
  const native = nativeCapture();
  if (!native) return "denied";
  return (await native.requestPermission()) ? "granted" : "denied";
}

export async function recordSpeech(signal: AbortSignal, appActive: boolean): Promise<{ bytes?: ArrayBuffer; uri?: string }> {
  const native = nativeCapture();
  if (native && Platform.OS !== "web") {
    const uri = await native.recordWav(4000, appActive);
    if (signal.aborted) {
      native.stopRecording();
      throw new Error("Stopped.");
    }
    return { uri };
  }
  if (Platform.OS !== "web") {
    throw new Error("Speech capture runs in the Android or iOS build. You can still type.");
  }
  const bytes = await recordWebWav(signal);
  return { bytes };
}

export function stopCapture(): void {
  nativeCapture()?.stopRecording();
}

/** Deletes a recording file once it has been uploaded. Safe to call with any value. */
export function discardRecording(uri: string | undefined): void {
  if (!uri) return;
  try {
    nativeCapture()?.deleteRecording?.(uri.replace(/^file:\/\//, ""));
  } catch {
    // A leftover file in the cache is harmless; the OS clears the cache when it needs space.
  }
}

/** True when a local wake-word model is installed, so background listening can do something useful. */
export function wakeModelInstalled(): boolean {
  try {
    return nativeCapture()?.wakeModelInstalled() ?? false;
  } catch {
    return false;
  }
}

export const NO_WAKE_MODEL =
  "Background listening needs a local wake-word model, and none is installed in this build. Use the Mic button while Voice is open.";

export async function setAndroidListening(enabled: boolean): Promise<{ started: boolean; message: string }> {
  if (Platform.OS !== "android") return { started: false, message: "Background listening is an Android notification. iOS keeps the microphone on screen only." };
  const native = nativeCapture();
  if (!native) return { started: false, message: "Background listening needs the Android development build. The microphone button still works while Voice is open." };
  if (!enabled) {
    native.stopForeground();
    return { started: false, message: "Background listening is off." };
  }
  // Without a wake model the service would show a microphone notification and record nothing.
  if (!wakeModelInstalled()) return { started: false, message: NO_WAKE_MODEL };
  // Android 14+ refuses a microphone foreground service without RECORD_AUDIO (SecurityException).
  const mic = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
  if (mic !== PermissionsAndroid.RESULTS.GRANTED) {
    return { started: false, message: "Background listening needs the microphone. Allow the microphone for Voice in system settings." };
  }
  if (Number(Platform.Version) >= 33) {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  }
  let started = false;
  try {
    started = native.startForeground("Microphone is on. Open Voice to stop listening.") !== false;
  } catch {
    started = false;
  }
  if (!started) return { started: false, message: "Android did not allow background listening right now. Open Voice and try again." };
  return { started: true, message: "Android is showing the microphone notification. Listening stops when you turn this off. It does not restart after a reboot." };
}

export function speakOnDevice(text: string): void {
  Speech.speak(text, { language: "en-US" });
}

export function stopSpeech(): void {
  Speech.stop();
}

export async function playWav(audio: ArrayBuffer): Promise<void> {
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(new Blob([audio], { type: "audio/wav" }));
    const player = new globalThis.Audio(url);
    player.onended = () => {
      URL.revokeObjectURL(url);
      player.src = "";
    };
    await player.play();
    return;
  }
  const ExpoAv = await import("expo-av");
  const uri = `data:audio/wav;base64,${bytesToBase64(audio)}`;
  const sound = await ExpoAv.Audio.Sound.createAsync({ uri });
  sound.sound.setOnPlaybackStatusUpdate((status) => {
    if (status.isLoaded && status.didJustFinish) void sound.sound.unloadAsync();
  });
  await sound.sound.playAsync();
}

function bytesToBase64(audio: ArrayBuffer): string {
  const view = new Uint8Array(audio);
  let binary = "";
  for (let index = 0; index < view.length; index += 0x8000) {
    binary += String.fromCharCode(...view.subarray(index, index + 0x8000));
  }
  return globalThis.btoa(binary);
}

function recordWebWav(signal: AbortSignal): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const chunks: Float32Array[] = [];
      const finish = () => {
        processor.disconnect();
        source.disconnect();
        stream.getTracks().forEach((track) => track.stop());
        const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const pcm = new Int16Array(length);
        let offset = 0;
        for (const chunk of chunks) {
          for (let index = 0; index < chunk.length; index += 1) {
            const sample = Math.max(-1, Math.min(1, chunk[index] ?? 0));
            pcm[offset] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
            offset += 1;
          }
        }
        const rate = context.sampleRate;
        void context.close();
        resolve(wavFromPcm(pcm, rate));
      };
      const timer = setTimeout(finish, 2500);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        processor.disconnect();
        source.disconnect();
        stream.getTracks().forEach((track) => track.stop());
        void context.close();
        reject(new Error("Stopped."));
      });
      processor.onaudioprocess = (event) => {
        chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
      };
      source.connect(processor);
      processor.connect(context.destination);
    }).catch(() => reject(new Error("Microphone permission is blocked.")));
  });
}
