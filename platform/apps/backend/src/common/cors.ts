export const LOCAL_ORIGINS = [
  "http://127.0.0.1:5173",
  "http://localhost:5173",
  "http://127.0.0.1:8081",
  "http://localhost:8081",
];

export function allowedOrigin(origin: string | undefined, extra: string[] = []): boolean {
  if (!origin) return true;
  if (LOCAL_ORIGINS.includes(origin)) return true;
  return extra.some((item) => item === origin && item.startsWith("https://"));
}

export function extraOrigins(value: string | undefined): string[] {
  return (value || "").split(",").map((item) => item.trim()).filter((item) => item.startsWith("https://"));
}
