import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { fetchWithRetry, type FetchOutcome } from "../http/fetch-with-retry";
import type { Headline } from "./extract";

/**
 * Google News RSS search. We read only headline, link, date and publisher.
 * We never fetch weather.com article pages.
 */
export const GOOGLE_NEWS_QUERIES = {
  /** Weather Channel's own headlines: the source that confirms a name. */
  twc: '"Winter Storm" site:weather.com when:14d',
  /** Other outlets repeating TWC names: corroboration and region hints only. */
  corroborating: '"Winter Storm" "Weather Channel" when:7d',
} as const;

export function googleNewsUrl(query: string): string {
  const q = new URLSearchParams({ q: query, hl: "en-US", gl: "US", ceid: "US:en" });
  return `https://news.google.com/rss/search?${q.toString()}`;
}

const Item = z.object({
  title: z.union([z.string(), z.number()]).transform(String),
  link: z.string(),
  pubDate: z.string().optional(),
  source: z.union([z.string(), z.object({ "#text": z.union([z.string(), z.number()]).optional(), "@_url": z.string().optional() })]).optional(),
});

export type ParseResult = { ok: true; headlines: Headline[]; rejected: number } | { ok: false; reason: string };

export function parseGoogleNewsRss(xml: string): ParseResult {
  let doc: unknown;
  try {
    doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: true }).parse(xml);
  } catch (e) {
    return { ok: false, reason: `XML parse error: ${(e as Error).message}` };
  }
  const channel = (doc as { rss?: { channel?: { item?: unknown } } })?.rss?.channel;
  if (!channel) return { ok: false, reason: "Not an RSS document (no rss.channel)" };
  const raw = channel.item == null ? [] : Array.isArray(channel.item) ? channel.item : [channel.item];
  const headlines: Headline[] = [];
  let rejected = 0;
  for (const r of raw) {
    const p = Item.safeParse(r);
    if (!p.success) { rejected++; continue; }
    const src = p.data.source;
    const source = typeof src === "string" ? src : src?.["#text"] != null ? String(src["#text"]) : null;
    const sourceUrl = typeof src === "object" ? src?.["@_url"] ?? null : null;
    const t = p.data.pubDate ? Date.parse(p.data.pubDate) : NaN;
    headlines.push({ title: p.data.title, url: p.data.link, publishedAt: Number.isNaN(t) ? null : new Date(t).toISOString(), source, sourceUrl });
  }
  return { ok: true, headlines, rejected };
}

export function fetchGoogleNews(query: string, userAgent: string, fetchImpl?: typeof fetch): Promise<FetchOutcome> {
  return fetchWithRetry(googleNewsUrl(query), { headers: { "User-Agent": userAgent, Accept: "application/rss+xml, application/xml" }, fetchImpl, maxAttempts: 3 });
}
