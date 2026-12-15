export async function readWeather(place: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const url = new URL(place ? `https://wttr.in/${encodeURIComponent(place)}` : "https://wttr.in/");
  url.searchParams.set("format", "%l: %C, %t");
  const response = await fetchImpl(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(7000),
    headers: { "user-agent": "curl/8.0", accept: "text/plain" },
  });
  if (response.status >= 300 && response.status < 400) return "";
  if (!response.ok) return "";
  if (response.url) {
    const host = new URL(response.url).hostname;
    if (host !== "wttr.in") return "";
  }
  const line = (await response.text()).replace(/\s+/g, " ").trim();
  if (!line || line.length > 160 || /<!doctype|<html|unknown location/i.test(line)) return "";
  return line;
}
