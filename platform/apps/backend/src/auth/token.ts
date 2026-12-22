import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";

export interface AuthUser {
  id: string;
  email: string;
  /** Sign-in session id. It stays the same across refreshes, so it names one device's session. */
  sid?: string;
}

const ACCESS_MS = 15 * 60 * 1000;
const REFRESH_MS = 14 * 24 * 60 * 60 * 1000;

interface Claims {
  sub?: string;
  email?: string;
  typ?: string;
  jti?: string;
  sid?: string;
  exp?: number;
}

function sign(payload: Claims, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  const sig = createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function claims(token: string, secret: string): Claims {
  const [header, body, sig] = token.split(".");
  if (!header || !body || !sig) throw new Error("bad token");
  const expected = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error("bad token");
  const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Claims;
  if (!parsed.exp || parsed.exp < Date.now()) throw new Error("bad token");
  return parsed;
}

export function signAccess(user: AuthUser, secret: string, now = Date.now()): string {
  return sign({ sub: user.id, email: user.email, typ: "access", ...(user.sid ? { sid: user.sid } : {}), exp: now + ACCESS_MS }, secret);
}

export function signRefresh(userId: string, secret: string, now = Date.now(), sid?: string): { token: string; hash: string; expiresAt: Date } {
  const jti = randomBytes(16).toString("hex");
  const token = sign({ sub: userId, typ: "refresh", jti, ...(sid ? { sid } : {}), exp: now + REFRESH_MS }, secret);
  return { token, hash: hashToken(token), expiresAt: new Date(now + REFRESH_MS) };
}

export function readAccess(token: string, secret: string): AuthUser {
  const parsed = claims(token, secret);
  if (parsed.typ !== "access" || !parsed.sub || !parsed.email) throw new Error("bad token");
  return { id: parsed.sub, email: parsed.email, ...(parsed.sid ? { sid: parsed.sid } : {}) };
}

/** When an access token stops working, in milliseconds since the epoch. Throws on a bad token. */
export function accessExpiry(token: string, secret: string): number {
  const parsed = claims(token, secret);
  if (parsed.typ !== "access") throw new Error("bad token");
  return parsed.exp as number;
}

export function readRefresh(token: string, secret: string): { userId: string; sid?: string } {
  const parsed = claims(token, secret);
  if (parsed.typ !== "refresh" || !parsed.sub) throw new Error("bad token");
  return { userId: parsed.sub, ...(parsed.sid ? { sid: parsed.sid } : {}) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export const ACCESS_SECONDS = ACCESS_MS / 1000;
