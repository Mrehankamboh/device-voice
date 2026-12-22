import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const PAIR_CODE_TTL_MS = 120_000;
export const PAIR_MAX_MISSES = 5;
export const DEVICE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function sameCode(left: string, right: string): boolean {
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b);
}

export class PairError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PairError";
  }
}

export function createPairing(now: () => number = Date.now) {
  let pending: { code: string; exp: number; misses: number } | null = null;
  const tokens = new Map<string, number>();
  const purge = (at: number) => {
    for (const [token, exp] of tokens) if (at > exp) tokens.delete(token);
  };
  return {
    start(): string {
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      pending = { code, exp: now() + PAIR_CODE_TTL_MS, misses: 0 };
      return code;
    },
    redeem(code: string, at = now()): string {
      if (!pending) throw new PairError("no pairing");
      if (at > pending.exp) {
        pending = null;
        throw new PairError("expired");
      }
      if (!sameCode(String(code), pending.code)) {
        pending.misses += 1;
        if (pending.misses >= PAIR_MAX_MISSES) {
          pending = null;
          throw new PairError("too many attempts");
        }
        throw new PairError("wrong code");
      }
      pending = null;
      const token = randomBytes(32).toString("base64url");
      tokens.set(token, at + DEVICE_TOKEN_TTL_MS);
      return token;
    },
    verify(token: string | undefined, at = now()): boolean {
      if (!token) return false;
      const exp = tokens.get(token);
      if (exp === undefined) return false;
      if (at > exp) {
        tokens.delete(token);
        return false;
      }
      return true;
    },
    isPending(at = now()): boolean {
      return Boolean(pending && at <= pending.exp);
    },
    devices(at = now()): number {
      purge(at);
      return tokens.size;
    },
    revokeAll(): void {
      tokens.clear();
      pending = null;
    },
    secrets(): string[] {
      return [...tokens.keys()];
    },
  };
}

export type Pairing = ReturnType<typeof createPairing>;

export function assertLanBind(host: string, pairingActive: boolean): string {
  if (!pairingActive) throw new Error("pairing not started");
  if (host === "0.0.0.0" || host === "::" || host === "127.0.0.1" || host.startsWith("127.")) {
    throw new Error("bind the LAN address");
  }
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) throw new Error("bind the LAN address");
  const parts = host.split(".").map((part) => Number(part));
  if (parts.some((part) => part > 255)) throw new Error("bind the LAN address");
  return host;
}
