import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

const KEY = "voice-token";
const REFRESH = "voice-refresh";

export async function loadToken(): Promise<string> {
  if (Platform.OS === "web") return globalThis.sessionStorage?.getItem(KEY) || "";
  return (await SecureStore.getItemAsync(KEY)) || "";
}

export async function loadRefresh(): Promise<string> {
  if (Platform.OS === "web") return globalThis.sessionStorage?.getItem(REFRESH) || "";
  return (await SecureStore.getItemAsync(REFRESH)) || "";
}

export async function saveRefresh(token: string): Promise<void> {
  if (Platform.OS === "web") {
    if (token) globalThis.sessionStorage?.setItem(REFRESH, token);
    else globalThis.sessionStorage?.removeItem(REFRESH);
    return;
  }
  if (token) await SecureStore.setItemAsync(REFRESH, token);
  else await SecureStore.deleteItemAsync(REFRESH);
}

export async function saveToken(token: string): Promise<void> {
  if (Platform.OS === "web") {
    if (token) globalThis.sessionStorage?.setItem(KEY, token);
    else globalThis.sessionStorage?.removeItem(KEY);
    return;
  }
  if (token) await SecureStore.setItemAsync(KEY, token);
  else await SecureStore.deleteItemAsync(KEY);
}
