export const LOOPBACK_HOST = "127.0.0.1";

export function assertLoopback(host: string): void {
  if (host !== LOOPBACK_HOST) {
    throw new Error("refusing non-loopback bind");
  }
}
