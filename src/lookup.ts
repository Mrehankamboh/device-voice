const ALLOWED = new Set(["www.youtube.com", "wttr.in", "api.duckduckgo.com", "en.wikipedia.org"]);

type LookupFetch = (input: string, init: RequestInit) => Promise<Response>;

export async function readAllowed(url: string, fetchImpl: LookupFetch = fetch): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !ALLOWED.has(parsed.hostname)) throw new Error("host");
  const response = await fetchImpl(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
    headers: {
      "User-Agent": parsed.hostname === "wttr.in" ? "curl/8.0" : "Mozilla/5.0",
      Accept: parsed.hostname === "wttr.in" ? "text/plain" : "*/*",
    },
  });
  if (response.status >= 300 && response.status < 400) throw new Error("redirect");
  if (!response.ok) throw new Error("lookup");
  return response.text();
}

export function readWeather(body: string): string {
  const boxed = /term-container">([^<]+)/.exec(body);
  const line = (boxed?.[1] ?? body).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!line || line.length > 160 || /<!doctype|<html/i.test(line)) return "I couldn't read the weather.";
  return `The weather is ${line}.`;
}

export function firstVideoId(html: string): string | null {
  const match = /"videoId":"([a-zA-Z0-9_-]{11})"/.exec(html);
  return match?.[1] ?? null;
}

export function youtubeSearchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query.slice(0, 120))}`;
}

export function youtubeWatchUrl(id: string): string {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) throw new Error("video");
  return `https://www.youtube.com/watch?v=${id}&autoplay=1`;
}

export function duckUrl(query: string): string {
  return `https://api.duckduckgo.com/?q=${encodeURIComponent(query.slice(0, 160))}&format=json&no_html=1&skip_disambig=1`;
}

export function wikiUrl(query: string): string {
  const title = query.trim().replace(/\s+/g, "_").slice(0, 120);
  return `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
}

export function readDuck(json: string): string | null {
  let data: { AbstractText?: string; Abstract?: string; Answer?: string };
  try {
    data = JSON.parse(json) as { AbstractText?: string; Abstract?: string; Answer?: string };
  } catch {
    return null;
  }
  return clip(data.AbstractText || data.Answer || data.Abstract || "");
}

export function readWiki(json: string): string | null {
  let data: { extract?: string; type?: string };
  try {
    data = JSON.parse(json) as { extract?: string; type?: string };
  } catch {
    return null;
  }
  if (data.type === "disambiguation") return null;
  return clip(data.extract || "");
}

function clip(text: string): string | null {
  const clean = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const sentence = clean.split(/(?<=[.!?])\s/)[0] ?? clean;
  return sentence.length > 320 ? `${sentence.slice(0, 317)}...` : sentence;
}

export function weatherUrl(place?: string): string {
  const where = place ? encodeURIComponent(place.trim().slice(0, 60)) : "";
  return `https://wttr.in/${where}?format=%l:+%C,+%t`;
}

export async function weatherLine(fetchImpl: LookupFetch = fetch, place?: string): Promise<string> {
  const body = await readAllowed(weatherUrl(place), fetchImpl);
  return readWeather(body);
}

export async function factLine(query: string, fetchImpl: LookupFetch = fetch): Promise<string> {
  try {
    const duck = readDuck(await readAllowed(duckUrl(query), fetchImpl));
    if (duck) return duck;
  } catch {
    /* try wikipedia */
  }
  try {
    const wiki = readWiki(await readAllowed(wikiUrl(query), fetchImpl));
    if (wiki) return wiki;
  } catch {
    /* no public summary */
  }
  return `I don't have a short answer for ${query}.`;
}

export function videoIds(html: string): string[] {
  const found: string[] = [];
  for (const match of html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)) {
    if (!found.includes(match[1])) found.push(match[1]);
    if (found.length >= 8) break;
  }
  return found;
}

const queue = { query: "", ids: [] as string[], index: -1 };

export async function playLine(
  requested: string,
  openUrl: (url: string) => Promise<void>,
  fetchImpl: LookupFetch = fetch,
): Promise<string> {
  if (requested.startsWith("__id__")) {
    const id = requested.slice(6);
    await openUrl(youtubeWatchUrl(id));
    queue.index = Math.max(queue.index, 0);
    return "Playing that song on YouTube.";
  }
  let query = requested;
  if (query === "__next__" && queue.index + 1 < queue.ids.length) {
    queue.index += 1;
    await openUrl(youtubeWatchUrl(queue.ids[queue.index]));
    return "Playing the next song.";
  }
  if (query === "__next__") query = queue.query || "popular songs";
  const search = youtubeSearchUrl(query);
  try {
    const ids = videoIds(await readAllowed(search, fetchImpl));
    const current = queue.ids[queue.index];
    let index = 0;
    if (ids.length > 1 && ids[0] === current && (requested === "__next__" || query === queue.query)) index = 1;
    if (ids.length) {
      queue.query = query;
      queue.ids = ids;
      queue.index = index;
      await openUrl(youtubeWatchUrl(ids[index]));
      const label = query === "popular songs" ? "a song" : query;
      return requested === "__next__" ? "Playing the next song." : `Playing ${label} on YouTube.`;
    }
  } catch {
    /* open the search page instead */
  }
  await openUrl(search);
  return `Opened YouTube search for ${query}.`;
}
