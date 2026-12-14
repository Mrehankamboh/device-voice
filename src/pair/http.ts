import { redactSecrets } from "../redact.js";

export function phoneResponse(reply: string, secrets: Array<string | undefined>): { reply: string } {
  return { reply: redactSecrets(reply, secrets) };
}

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}
