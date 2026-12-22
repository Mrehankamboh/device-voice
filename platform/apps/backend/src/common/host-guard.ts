// DNS rebinding defence: a web page on an attacker's domain can point that domain at 127.0.0.1,
// but the browser still sends the attacker's name in the Host header. Only local names are served.
export const LOCAL_HOSTNAMES = ["127.0.0.1", "localhost", "10.0.2.2"];

export function allowedHosts(port: number | string): Set<string> {
  return new Set(LOCAL_HOSTNAMES.map((name) => `${name}:${port}`));
}

export function hostAllowed(host: string | undefined, allowed: Set<string>): boolean {
  if (!host) return false;
  return allowed.has(host.trim().toLowerCase());
}

export const HOST_REFUSED_MESSAGE = "This local API only answers requests addressed to 127.0.0.1, localhost, or 10.0.2.2 on its own port.";
