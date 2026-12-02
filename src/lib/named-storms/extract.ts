/**
 * Pure extraction of Weather Channel storm names from news headlines.
 *
 * "Winter Storm Fern To Bring Snow, Ice To Southeast" -> Fern.
 * Headlines in title case also produce false hits ("Winter Storm Slams ...",
 * "Major Winter Storm Targets ..."), so a capitalized word after "Winter Storm"
 * is only a *candidate* until a confirmation rule passes (see confirmCandidate).
 */
import { extractRegions } from "./regions";

export interface Headline {
  title: string;
  url: string;
  publishedAt: string | null;
  source: string | null;
  sourceUrl: string | null;
}

export interface NameMention { name: string; headline: Headline; isTwc: boolean }

/** Words that follow "Winter Storm" in title-case headlines but are not names. */
export const NOT_NAMES = new Set(
  `A An And As At Be Been Being Brings Bringing Brews Brewing Batters Blankets Buries By Can Cancels Causes Closes
  Continues Could Coming Creates Cuts Deaths Death Delays Disrupts Does Dumps Ends Eyes Exits Expands Expected
  Explained Fallout Forecast Forms For From Grows Gets Has Hammers Heads Hits Impacts In Intensifies Into Is It
  Kills Knocks Latest Leaves Live Looms Makes May Might Moves Name Names Naming Nears News Now Of On Outlook Over
  Pounds Possible Power Recap Reaches Rolls Season Set Sets Shifts Shifting Slams Snarls Snow Spreads Starts Strikes
  Strengthens Takes Targets Threat Threatens Timeline To Totals Tracker Tracking Travel Turns Underway Update Updates
  Upgraded Warning Warnings Watch Watches Weakens Week Weekend What When Where Why Will With Wreaks Ice Rain Sleet
  Today Tonight Tomorrow Monday Tuesday Wednesday Thursday Friday Saturday Sunday`
    .split(/\s+/).filter(Boolean),
);

const NAME_RE = /\bWinter Storm ([A-Z][a-z]{2,15})\b/g;

export function isTwcSource(h: Pick<Headline, "source" | "sourceUrl">): boolean {
  if (h.sourceUrl) {
    try {
      const host = new URL(h.sourceUrl).hostname.replace(/^www\./, "");
      return host === "weather.com";
    } catch { /* fall through */ }
  }
  return h.source === "The Weather Channel";
}

/** Google News appends " - Publisher" to titles; strip it before matching. */
export function cleanTitle(title: string, source: string | null): string {
  const t = title.trim();
  if (source && t.endsWith(` - ${source}`)) return t.slice(0, -(source.length + 3));
  return t;
}

export function extractMentions(headlines: Headline[]): NameMention[] {
  const out: NameMention[] = [];
  for (const h of headlines) {
    const title = cleanTitle(h.title, h.source);
    for (const m of title.matchAll(NAME_RE)) {
      const name = m[1];
      if (NOT_NAMES.has(name)) continue;
      out.push({ name, headline: { ...h, title }, isTwc: isTwcSource(h) });
    }
  }
  return out;
}

export interface CandidateSummary {
  name: string;
  twcHeadlines: Headline[];
  otherHeadlines: Headline[];
  regions: string[];
  regionTerms: string[];
  firstPublishedAt: string | null;
}

export function summarize(mentions: NameMention[]): CandidateSummary[] {
  const by = new Map<string, NameMention[]>();
  for (const m of mentions) by.set(m.name, [...(by.get(m.name) ?? []), m]);
  return [...by.entries()].map(([name, ms]) => {
    const uniq = (hs: Headline[]) => [...new Map(hs.map((h) => [h.url, h])).values()];
    const twc = uniq(ms.filter((m) => m.isTwc).map((m) => m.headline));
    const other = uniq(ms.filter((m) => !m.isTwc).map((m) => m.headline));
    const reg = extractRegions([...twc, ...other].map((h) => h.title).join(" . "));
    const dates = [...twc, ...other].map((h) => h.publishedAt).filter((d): d is string => !!d).sort();
    return { name, twcHeadlines: twc, otherHeadlines: other, regions: reg.codes, regionTerms: reg.terms, firstPublishedAt: dates[0] ?? null };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Confirmation rule (product decision: names from TWC headlines apply automatically):
 *  - the name appears in a Weather Channel headline, AND
 *  - either it is on the configured TWC season list, or it appears in 2+ distinct TWC headlines.
 * The second condition guards against an unlisted title-case word slipping past NOT_NAMES.
 * A season list never creates a name on its own: a headline is always required.
 */
export function confirmCandidate(c: CandidateSummary, seasonNames: ReadonlySet<string>): { confirmed: boolean; reason: string } {
  if (c.twcHeadlines.length === 0) return { confirmed: false, reason: "No Weather Channel headline yet" };
  if (seasonNames.has(c.name)) return { confirmed: true, reason: "Weather Channel headline; name is on the configured season list" };
  if (c.twcHeadlines.length >= 2) return { confirmed: true, reason: `${c.twcHeadlines.length} Weather Channel headlines use this name` };
  return { confirmed: false, reason: "One Weather Channel headline and name not on the season list; waiting for a second headline" };
}
