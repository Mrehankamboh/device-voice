import { timingSafeEqual, randomBytes } from "node:crypto";

export function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function sessionCookie(token: string): string {
  return `dv_session=${token}; HttpOnly; SameSite=Strict; Path=/`;
}

export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const name = trimmed.slice(0, eq);
    if (name !== "dv_session") continue;
    return trimmed.slice(eq + 1);
  }
  return null;
}

export function sessionOk(cookieHeader: string | undefined, token: string): boolean {
  const got = readSessionCookie(cookieHeader);
  if (!got) return false;
  const left = Buffer.from(got);
  const right = Buffer.from(token);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
