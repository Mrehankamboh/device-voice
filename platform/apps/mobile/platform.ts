export type PhonePlatform = "android" | "ios" | "web";
export type AppActivity = "active" | "background" | "inactive";
export type MicPermission = "granted" | "denied" | "prompt";

export interface ListeningInput {
  platform: PhonePlatform;
  appState: AppActivity;
  listeningEnabled: boolean;
  permission: MicPermission;
  foregroundService: boolean;
  wakeModelInstalled: boolean;
}

export interface ListeningDecision {
  record: boolean;
  wake: boolean;
  reason: string;
}

export function listeningDecision(input: ListeningInput): ListeningDecision {
  if (!input.listeningEnabled) {
    return { record: false, wake: false, reason: "Listening is off." };
  }
  if (input.permission === "denied") {
    return { record: false, wake: false, reason: "Microphone permission is blocked. Allow the microphone for Voice in system settings." };
  }
  if (input.permission !== "granted") {
    return { record: false, wake: false, reason: "Allow the microphone to record." };
  }
  if (input.platform === "ios") {
    if (input.appState !== "active") {
      return { record: false, wake: false, reason: "iOS only uses the microphone while Voice is open. It cannot listen in the background." };
    }
    return { record: true, wake: false, reason: "Wake word is not available on iOS. A Shortcut can open Voice, and the microphone works while the app is on screen." };
  }
  if (input.platform === "web") {
    if (input.appState !== "active") return { record: false, wake: false, reason: "The microphone works while this page is open." };
    return { record: true, wake: false, reason: "Wake word is not available in the browser preview." };
  }
  const inBackground = input.appState !== "active";
  if (inBackground && !input.foregroundService) {
    return { record: false, wake: false, reason: "Android can listen in the background only while the Voice notification is showing. Turn on background listening, or open the app and use the microphone button." };
  }
  const wake = input.foregroundService && input.wakeModelInstalled;
  return {
    record: true,
    wake,
    reason: wake
      ? "Wake word is armed while the microphone notification is visible."
      : "The microphone button works. A wake word stays off until a local model is installed and the microphone notification is showing.",
  };
}
