export function redactSecrets(text: string, secrets: Array<string | undefined>): string {
  const usable = secrets.filter((secret): secret is string => Boolean(secret && secret.length >= 4));
  usable.sort((a, b) => b.length - a.length);
  let out = text;
  for (const secret of usable) {
    if (!out.includes(secret)) continue;
    out = out.split(secret).join("[redacted]");
  }
  return out;
}
