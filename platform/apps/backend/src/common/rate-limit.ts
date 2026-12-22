import { createHash } from "crypto";

const buckets = new Map<string, number[]>();
const MAX_KEYS = 5000;

export const TOO_MANY_MESSAGE = "Too many requests. Wait a minute and try again.";

/** Per account (or per refresh token) on one auth route. */
export const AUTH_PER_IDENTITY = 8;
/** Safety cap for every auth request from one address, whatever account it names. */
export const AUTH_GLOBAL_CAP = 60;
/** Per signed-in session (bearer token) on the rest of the API. */
export const API_PER_SESSION = 120;
/** Safety cap for every API request from one address. */
export const API_GLOBAL_CAP = 600;

function recent(key: string, windowMs: number, now: number): number[] {
  return (buckets.get(key) ?? []).filter((time) => now - time < windowMs);
}

function record(key: string, hits: number[]): void {
  // Delete first so an active key moves to the end and the eviction below drops idle keys, not busy ones.
  buckets.delete(key);
  buckets.set(key, hits);
  while (buckets.size > MAX_KEYS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

export function allow(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  return allowAll([{ key, limit }], windowMs, now);
}

/** Counts a hit against every rule only when all of them still have room, so a refused request uses no budget. */
export function allowAll(rules: { key: string; limit: number }[], windowMs: number, now = Date.now()): boolean {
  const current = rules.map((rule) => ({ ...rule, hits: recent(rule.key, windowMs, now) }));
  if (current.some((rule) => rule.hits.length >= rule.limit)) {
    for (const rule of current) record(rule.key, rule.hits);
    return false;
  }
  for (const rule of current) {
    rule.hits.push(now);
    record(rule.key, rule.hits);
  }
  return true;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

/**
 * Auth limits are keyed by route + account (normalised email, or the refresh token) + address.
 * Every device on this PC arrives from 127.0.0.1, so keying by address alone let one device lock out the rest.
 */
export function allowAuth(route: string, identity: string, ip: string | undefined, now = Date.now()): boolean {
  const address = ip || "local";
  return allowAll([
    { key: `auth:${route}:${digest(identity.trim().toLowerCase())}:${address}`, limit: AUTH_PER_IDENTITY },
    { key: `auth-all:${address}`, limit: AUTH_GLOBAL_CAP },
  ], 60_000, now);
}

/** API limits are keyed by the bearer token, with a cap per address on top. */
export function allowApi(authorization: string | undefined, ip: string | undefined, now = Date.now()): boolean {
  const address = ip || "local";
  const header = String(authorization ?? "");
  const session = header.startsWith("Bearer ") && header.length > 7 ? digest(header.slice(7)) : "anon";
  return allowAll([
    { key: `api:${session}:${address}`, limit: API_PER_SESSION },
    { key: `api-all:${address}`, limit: API_GLOBAL_CAP },
  ], 60_000, now);
}

export function resetLimits(): void {
  buckets.clear();
}
