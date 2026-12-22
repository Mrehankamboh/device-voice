// SESSION_SECRET signs every access and refresh token. A short or published value lets anyone forge a sign-in.
export const PLACEHOLDER_SECRETS = new Set(["replace-with-a-long-local-secret", "changeme", "secret"]);
export const MIN_SECRET_LENGTH = 32;
export const GENERATE_SECRET_HINT = "Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\" and put it in apps/backend/.env.";

/** Returns a sentence explaining what is wrong with the secret, or null when it is usable. */
export function sessionSecretProblem(secret: string | undefined): string | null {
  const value = (secret ?? "").trim();
  if (!value) return `SESSION_SECRET is missing. ${GENERATE_SECRET_HINT}`;
  if (PLACEHOLDER_SECRETS.has(value)) return `SESSION_SECRET is still the example placeholder. ${GENERATE_SECRET_HINT}`;
  if (value.length < MIN_SECRET_LENGTH) return `SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters. ${GENERATE_SECRET_HINT}`;
  return null;
}
