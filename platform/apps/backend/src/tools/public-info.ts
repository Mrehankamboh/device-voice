import { weatherQuery } from "./catalog";
import { readWeather } from "./weather";

const HOSTS = new Set(["api.duckduckgo.com", "en.wikipedia.org", "feeds.bbci.co.uk", "wttr.in"]);

async function readHost(url: URL, fetchImpl: typeof fetch, accept: string): Promise<string> {
  if (url.protocol !== "https:" || !HOSTS.has(url.hostname)) return "";
  const response = await fetchImpl(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(4000),
    headers: { "user-agent": "VoiceAssistant/0.1", accept },
  });
  if (response.status >= 300 || !response.ok) return "";
  if (response.url && new URL(response.url).hostname !== url.hostname) return "";
  return response.text();
}

function searchTerms(question: string): string {
  return question
    .replace(/\b(what|whats|what's|who|when|where|why|how|is|are|was|were|the|a|an|of|in|on|to|tell|me|about|please|explain|describe|define|two|one|three|sentences?|short|kya|hai|kaun|ka|ki|ke|batao|bata)\b/gi, " ")
    .replace(/[?.!]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function sharesTerm(question: string, note: string): boolean {
  const words = searchTerms(question).toLowerCase().split(" ").filter((word) => word.length > 3);
  if (!words.length) return true;
  const hay = note.toLowerCase();
  return words.some((word) => hay.includes(word));
}

async function duck(question: string, fetchImpl: typeof fetch): Promise<string> {
  const url = new URL("https://api.duckduckgo.com/");
  url.searchParams.set("q", searchTerms(question) || question.slice(0, 180));
  url.searchParams.set("format", "json");
  url.searchParams.set("no_html", "1");
  url.searchParams.set("skip_disambig", "1");
  const raw = await readHost(url, fetchImpl, "application/json");
  if (!raw) return "";
  try {
    const body = JSON.parse(raw) as { AbstractText?: string; Answer?: string; RelatedTopics?: Array<{ Text?: string }> };
    const related = (body.RelatedTopics || []).find((item) => item && item.Text)?.Text || "";
    return (body.Answer || body.AbstractText || related).replace(/\s+/g, " ").trim().slice(0, 500);
  } catch {
    return "";
  }
}

async function wiki(question: string, fetchImpl: typeof fetch): Promise<string> {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("generator", "search");
  url.searchParams.set("gsrsearch", searchTerms(question) || question.slice(0, 120));
  url.searchParams.set("gsrlimit", "1");
  url.searchParams.set("prop", "extracts");
  url.searchParams.set("exintro", "1");
  url.searchParams.set("explaintext", "1");
  url.searchParams.set("format", "json");
  const raw = await readHost(url, fetchImpl, "application/json");
  if (!raw) return "";
  try {
    const body = JSON.parse(raw) as { query?: { pages?: Record<string, { extract?: string }> } };
    const page = Object.values(body.query?.pages || {})[0];
    const extract = (page?.extract || "").replace(/\s+/g, " ").trim();
    if (!extract) return "";
    const sentence = extract.split(/(?<=[.!?])\s/)[0] || extract;
    return sentence.slice(0, 500);
  } catch {
    return "";
  }
}

async function headlines(fetchImpl: typeof fetch): Promise<string> {
  const raw = await readHost(new URL("https://feeds.bbci.co.uk/news/world/rss.xml"), fetchImpl, "application/rss+xml");
  if (!raw) return "";
  const titles = [...raw.matchAll(/<title>(?:<!\[CDATA\[)?([^<]{8,160})/g)]
    .map((match) => match[1].replace(/\]\]>$/, "").trim())
    .filter((title) => !/^BBC News/i.test(title))
    .slice(0, 3);
  return titles.length ? `Latest world headlines: ${titles.join(" | ")}` : "";
}

const LOOKUP_PREFIX = /^(?:please\s+)?(?:look\s*up|google|find out(?: about)?|search(?: the web)?(?: for)?)\s+/i;

/**
 * True when the user plainly asked for a public lookup: "look up …", "search for …", weather, or news.
 * Only these reach a public site while data sharing is off (see FREE_TIER_NOTICE in ai/privacy.ts).
 */
export function explicitLookup(question: string): boolean {
  const text = question.trim();
  if (!text) return false;
  if (LOOKUP_PREFIX.test(text)) return true;
  if (/\b(news|headlines?|khabar|khabrein)\b/i.test(text) || /خبر/.test(text)) return true;
  return /\b(weather|mausam|forecast|temperature)\b/i.test(text) || /موسم/.test(text);
}

export async function publicInfo(question: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const text = question.trim().replace(LOOKUP_PREFIX, "").slice(0, 200);
  if (!text) return "";
  try {
    if (/\b(news|headlines?|khabar|khabrein)\b/i.test(text) || /خبر/.test(text)) return await headlines(fetchImpl);
    if (/\b(weather|mausam|forecast|temperature)\b/i.test(text) || /موسم/.test(text)) {
      const place = weatherQuery(text) || "";
      const line = await readWeather(place, fetchImpl);
      return line ? `Weather: ${line}` : "";
    }
    const direct = await duck(text, fetchImpl);
    if (direct) return direct;
    const article = await wiki(text, fetchImpl);
    return article && sharesTerm(text, article) ? article : "";
  } catch {
    return "";
  }
}
