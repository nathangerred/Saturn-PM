/**
 * Conservative extraction of snow/ice amounts from alert text.
 *
 * Only explicit numeric statements are parsed ("between 8 and 12 inches",
 * "of 6 to 10 inches", "up to 3 inches", "one tenth of an inch"). Anything
 * ambiguous returns null: the scorer treats null as "unknown", never as zero
 * and never as a favorable value. Every match is returned so the UI can show
 * exactly which sentence a number came from.
 *
 * Elevation: NWS often writes "14 to 20 inches above 9000 feet; 5 to 10 inches
 * above 8000 feet; up to 4 inches above 7000 feet". Mountain amounts must not be
 * read as valley or city amounts, so the representative value comes from the
 * unqualified (or lowest-elevation) tier, and the mountain maximum is kept separately.
 */
export interface AccumulationParse {
  /** Representative amounts: unqualified, or the lowest-elevation tier when every amount is elevation-qualified. */
  snowMinIn: number | null;
  snowMaxIn: number | null;
  iceMaxIn: number | null;
  /** True when the text gives different amounts by elevation ("above 8000 feet"). */
  elevationDependent: boolean;
  /** Highest amount anywhere in the text, including mountain tiers. Never used for scoring. */
  snowHighElevationMaxIn: number | null;
  /** True when separate sentences give different amounts for different places ("For Portage, ..."). */
  locationVaries: boolean;
  matches: { kind: "snow" | "ice"; text: string }[];
}

const WORD_NUM: Record<string, number> = {
  "a few hundredths": 0.03,
  "a light glaze": 0.01,
  "a glaze": 0.01,
  "one tenth": 0.1,
  "one-tenth": 0.1,
  "two tenths": 0.2,
  "two-tenths": 0.2,
  "three tenths": 0.3,
  "a tenth": 0.1,
  "a quarter": 0.25,
  "one quarter": 0.25,
  "one-quarter": 0.25,
  "a third": 0.33,
  "one third": 0.33,
  "a half": 0.5,
  "one half": 0.5,
  "one-half": 0.5,
  "three quarters": 0.75,
  "three-quarters": 0.75,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, fifteen: 15, eighteen: 18, twenty: 20,
};

const NUM = String.raw`(\d+(?:\.\d+)?|${Object.keys(WORD_NUM)
  .sort((a, b) => b.length - a.length)
  .map((w) => w.replace(/[-]/g, "\\-"))
  .join("|")})`;

function toNum(s: string): number | null {
  const t = s.trim().toLowerCase();
  if (/^\d/.test(t)) return Number(t);
  return WORD_NUM[t] ?? null;
}

// Sentences are split so "snow" and "ice" amounts don't bleed into each other.
function sentences(text: string): string[] {
  return text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+|\*\s+/);
}

const INCH = String.raw`\s+(?:of an\s+)?inch(?:es)?`;
const ELEV = String.raw`(?:\s+(above|below|over|under)\s+(\d[\d,]*)\s*(?:feet|ft))?`;
const SEGMENT = new RegExp(
  [
    String.raw`(?:between|of|from|around|about)?\s*${NUM}\s+(?:and|to)\s+${NUM}${INCH}${ELEV}`,
    String.raw`(up to|as much as|around|about|of|near|in excess of|over|more than)\s+${NUM}${INCH}${ELEV}`,
  ].join("|"),
  "gi",
);

interface Segment { lo: number | null; hi: number; elevDir: string | null; elevFt: number | null }

function segments(s: string): Segment[] {
  const out: Segment[] = [];
  for (const m of s.matchAll(SEGMENT)) {
    if (m[2] !== undefined) {
      const lo = toNum(m[1]), hi = toNum(m[2]);
      if (hi == null) continue;
      out.push({ lo, hi, elevDir: m[3]?.toLowerCase() ?? null, elevFt: m[4] ? Number(m[4].replace(/,/g, "")) : null });
    } else {
      const hi = toNum(m[6]);
      if (hi == null) continue;
      const atLeast = /in excess of|over|more than/i.test(m[5]);
      out.push({ lo: atLeast ? hi : null, hi, elevDir: m[7]?.toLowerCase() ?? null, elevFt: m[8] ? Number(m[8].replace(/,/g, "")) : null });
    }
  }
  return out;
}

export function parseAccumulations(...texts: (string | null | undefined)[]): AccumulationParse {
  const out: AccumulationParse = { snowMinIn: null, snowMaxIn: null, iceMaxIn: null, elevationDependent: false, snowHighElevationMaxIn: null, locationVaries: false, matches: [] };
  const joined = texts.filter(Boolean).join(" ");
  const snowSegs: Segment[] = [];
  const snowSentenceMaxes = new Set<number>();

  for (const s of sentences(joined)) {
    const lower = s.toLowerCase();
    const isIce = /\bice accumulation|\bice amounts|\bfreezing rain accumulation|\bglaze\b/.test(lower);
    const isSnow = !isIce && /\bsnow(fall)? accumulation|\btotal snow|\bsnow amounts|\badditional snow|\bsnowfall totals?/.test(lower);
    if (!isIce && !isSnow) continue;
    const segs = segments(s);
    if (!segs.length) continue;
    out.matches.push({ kind: isIce ? "ice" : "snow", text: s.trim().slice(0, 300) });
    if (isIce) out.iceMaxIn = Math.max(out.iceMaxIn ?? 0, ...segs.map((g) => g.hi));
    else {
      snowSegs.push(...segs);
      snowSentenceMaxes.add(Math.max(...segs.map((g) => g.hi)));
    }
  }

  if (snowSegs.length) {
    const high = snowSegs.filter((g) => g.elevDir === "above" || g.elevDir === "over");
    const low = snowSegs.filter((g) => !high.includes(g));
    let rep = low;
    if (!rep.length) {
      const minFt = Math.min(...high.map((g) => g.elevFt ?? Infinity));
      rep = high.filter((g) => (g.elevFt ?? Infinity) === minFt);
    }
    out.elevationDependent = high.length > 0;
    out.locationVaries = snowSentenceMaxes.size > 1;
    out.snowMaxIn = Math.max(...rep.map((g) => g.hi));
    const los = rep.map((g) => g.lo).filter((v): v is number => v != null);
    out.snowMinIn = los.length ? Math.min(...los) : null;
    const allMax = Math.max(...snowSegs.map((g) => g.hi));
    out.snowHighElevationMaxIn = out.elevationDependent ? allMax : null;
  }
  return out;
}
