import { randomBytes, randomInt } from "node:crypto";

export class PairError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PairError";
  }
}

export function createPairing(now: () => number = Date.now) {
  let pending: { code: string; exp: number } | null = null;
  const tokens = new Set<string>();
  return {
    start(): string {
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      pending = { code, exp: now() + 120_000 };
      return code;
    },
    redeem(code: string, at = now()): string {
      if (!pending) throw new PairError("no pairing");
      if (at > pending.exp) {
        pending = null;
        throw new PairError("expired");
      }
      if (code !== pending.code) throw new PairError("wrong code");
      pending = null;
      const token = randomBytes(32).toString("base64url");
      tokens.add(token);
      return token;
    },
    verify(token: string | undefined): boolean {
      return Boolean(token && tokens.has(token));
    },
    secrets(): string[] {
      return [...tokens];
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
