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

// DNS rebinding guard: the page and API answer only to the loopback names they are served on.
export function hostAllowed(host: string | undefined, port: number | undefined): boolean {
  if (!host || !port) return false;
  const value = host.trim().toLowerCase();
  return value === `127.0.0.1:${port}` || value === `localhost:${port}`;
}

// A POST from the page carries its own origin, or none (older clients). Any other origin is refused.
export function originAllowed(origin: string | undefined, port: number | undefined): boolean {
  if (origin === undefined) return true;
  if (!port) return false;
  const value = origin.trim().toLowerCase();
  return value === `http://127.0.0.1:${port}` || value === `http://localhost:${port}`;
}

// Fetch metadata: a browser marks cross-site requests even when Origin is stripped.
export function fetchSiteAllowed(site: string | string[] | undefined): boolean {
  if (site === undefined) return true;
  return site === "same-origin" || site === "none";
}

export function contentTypeIs(header: string | undefined, type: string): boolean {
  if (!header) return false;
  return header.split(";")[0].trim().toLowerCase() === type;
}
