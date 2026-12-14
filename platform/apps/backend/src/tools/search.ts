export interface SearchAnswer {
  text: string;
  limited: boolean;
}

let lastSearch = 0;

export function resetSearchClock(): void {
  lastSearch = 0;
}

export async function searchWeb(query: string, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<SearchAnswer> {
  if (now - lastSearch < 2000) return { text: "", limited: true };
  lastSearch = now;
  const url = new URL("https://api.duckduckgo.com/");
  url.searchParams.set("q", query.slice(0, 200));
  url.searchParams.set("format", "json");
  url.searchParams.set("no_html", "1");
  url.searchParams.set("skip_disambig", "1");
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(3500), headers: { "user-agent": "VoiceAssistant/0.1" } });
  if (!response.ok) return { text: "", limited: true };
  const body = await response.json() as { AbstractText?: string; Answer?: string };
  const text = (body.AbstractText || body.Answer || "").trim();
  return { text: text.slice(0, 500), limited: !text };
}
