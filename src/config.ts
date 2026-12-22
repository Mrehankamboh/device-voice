import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export type VoiceConfig = {
  apiKey?: string;
  apiBase: string;
  model: string;
};

export function loadEnvFile(): void {
  dotenv.config({ path: path.join(ROOT, ".env") });
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): VoiceConfig {
  const apiKey = env.VOICE_API_KEY?.trim() || undefined;
  const apiBase = env.VOICE_API_BASE?.trim() || "";
  const model = env.VOICE_MODEL?.trim() || "";
  return { apiKey, apiBase, model };
}

// Country code added to local phone numbers (03xx..., or 10 digits starting with 3). Change it here for another country.
export const DEFAULT_COUNTRY_CODE = "92";
