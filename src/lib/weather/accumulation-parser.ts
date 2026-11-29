/**
 * Conservative extraction of snow/ice amounts from alert text.
 *
 * Only explicit numeric statements are parsed ("between 8 and 12 inches",
 * "of 6 to 10 inches", "up to 3 inches", "one tenth of an inch"). Anything
 * ambiguous returns null: the scorer treats null as "unknown", never as zero
 * and never as a favorable value. Every match is returned so the UI can show
 * exactly which sentence a number came from.
 */
export interface AccumulationParse {
  snowMinIn: number | null;
  snowMaxIn: number | null;
  iceMaxIn: number | null;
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

export function parseAccumulations(...texts: (string | null | undefined)[]): AccumulationParse {
  const out: AccumulationParse = { snowMinIn: null, snowMaxIn: null, iceMaxIn: null, matches: [] };
  const joined = texts.filter(Boolean).join(" ");
  const range = new RegExp(`(?:between|of|from)\\s+${NUM}\\s+(?:and|to)\\s+${NUM}\\s+(?:of an\\s+)?inch(?:es)?`, "i");
  const upTo = new RegExp(`(?:up to|as much as|around|of|near)\\s+${NUM}\\s+(?:of an\\s+)?inch(?:es)?`, "i");
  const highHigh = new RegExp(`(?:in excess of|over|more than)\\s+${NUM}\\s+(?:of an\\s+)?inch(?:es)?`, "i");

  for (const s of sentences(joined)) {
    const lower = s.toLowerCase();
    const isIce = /\bice accumulation|\bice amounts|\bfreezing rain accumulation|\bglaze\b/.test(lower);
    const isSnow = !isIce && /\bsnow(fall)? accumulation|\btotal snow|\bsnow amounts|\badditional snow|\bsnowfall totals?/.test(lower);
    if (!isIce && !isSnow) continue;

    let lo: number | null = null;
    let hi: number | null = null;
    const r = s.match(range);
    if (r) {
      lo = toNum(r[1]);
      hi = toNum(r[2]);
    } else {
      const u = s.match(upTo) ?? s.match(highHigh);
      if (u) hi = toNum(u[1]);
      if (u && /in excess of|over|more than/i.test(u[0])) lo = hi;
    }
    if (hi == null) continue;

    out.matches.push({ kind: isIce ? "ice" : "snow", text: s.trim().slice(0, 300) });
    if (isIce) {
      out.iceMaxIn = Math.max(out.iceMaxIn ?? 0, hi);
    } else {
      out.snowMaxIn = Math.max(out.snowMaxIn ?? 0, hi);
      if (lo != null) out.snowMinIn = out.snowMinIn == null ? lo : Math.min(out.snowMinIn, lo);
    }
  }
  return out;
}
