import { parseUgc } from "./ugc";

/**
 * NWS Hazardous Weather Outlook (HWO) parsing.
 *
 * Each local office issues an HWO several times a day. Its ".DAYS TWO THROUGH
 * SEVEN..." section is often the first official mention of a coming winter storm,
 * before any watch. We look for explicit winter-hazard phrases, skip negated
 * sentences ("no winter weather is expected"), and keep the sentence as evidence.
 */
export type HwoHazard = "winter_storm" | "heavy_snow" | "blizzard" | "ice" | "lake_effect_snow";

export interface HwoSignal {
  hazard: HwoHazard;
  period: "day_one" | "days_two_through_seven";
  excerpt: string;
  zoneCodes: string[];
  /** Strong signals are worth telling people about; weak ones are recorded only. */
  strength: "strong" | "weak";
}

const HAZARDS: { hazard: HwoHazard; re: RegExp; strength: "strong" | "weak" }[] = [
  { hazard: "blizzard", re: /\bblizzard\b/i, strength: "strong" },
  { hazard: "winter_storm", re: /\b(significant|major|strong|potent|powerful)?\s*winter storm\b/i, strength: "strong" },
  { hazard: "ice", re: /\b(significant|heavy|damaging)\s+(ice|icing)\b|\bice accumulations?\b|\bice storm\b/i, strength: "strong" },
  { hazard: "heavy_snow", re: /\bheavy snow\b|\bsignificant snow(fall)?\b|\bplowable snow\b|\bsignificant (snow )?accumulations?\b/i, strength: "strong" },
  { hazard: "lake_effect_snow", re: /\blake[- ]effect snow\b/i, strength: "strong" },
  { hazard: "heavy_snow", re: /\baccumulating snow\b|\bsnow accumulations?\b/i, strength: "weak" },
  { hazard: "ice", re: /\bfreezing rain\b|\bfreezing drizzle\b|\bslick (roads|travel)\b/i, strength: "weak" },
];

const NEGATED = /\b(no|not)\b[^.]*\b(expected|anticipated|forecast)\b|\bis low\b|\bunlikely\b/i;
/** "Light snow" sentences are not contractor-relevant unless they also say heavy/significant. */
const LIGHT_ONLY = (s: string) => /\blight\b|\bminor\b|\bdusting\b/i.test(s) && !/\b(heavy|significant|major)\b/i.test(s);

function sentences(text: string): string[] {
  return text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

/** Split a product into segments ($$-separated), each with its own UGC list. */
export function parseHwo(productText: string): HwoSignal[] {
  const out: HwoSignal[] = [];
  for (const seg of productText.split(/^\$\$\s*$/m)) {
    const ugcLines: string[] = [];
    const lines = seg.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (/^[A-Z]{2}[ZC]\d{3}/.test(lines[i].trim())) {
        let j = i;
        while (j < lines.length && !/-\d{6}-\s*$/.test(lines[j].trim())) ugcLines.push(lines[j++].trim());
        if (j < lines.length) ugcLines.push(lines[j].trim());
        break;
      }
    }
    const zoneCodes = parseUgc(ugcLines.join(""));
    if (!zoneCodes.length) continue;

    const sections: { period: HwoSignal["period"]; text: string }[] = [];
    const re = /^\.(DAY ONE|DAYS TWO THROUGH SEVEN)\.\.\.([\s\S]*?)(?=^\.[A-Z][A-Z ]+\.\.\.|^\$\$|(?![\s\S]))/gm;
    for (const m of seg.matchAll(re)) {
      sections.push({ period: m[1] === "DAY ONE" ? "day_one" : "days_two_through_seven", text: m[2] });
    }
    for (const sec of sections) {
      const seen = new Set<string>();
      for (const s of sentences(sec.text)) {
        if (NEGATED.test(s) || LIGHT_ONLY(s)) continue;
        for (const h of HAZARDS) {
          if (!h.re.test(s)) continue;
          const key = `${h.hazard}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ hazard: h.hazard, period: sec.period, excerpt: s.slice(0, 400), zoneCodes, strength: h.strength });
        }
      }
    }
  }
  // Keep the strongest evidence per hazard+period.
  const best = new Map<string, HwoSignal>();
  for (const s of out) {
    const k = `${s.hazard}|${s.period}`;
    const prev = best.get(k);
    if (!prev || (prev.strength === "weak" && s.strength === "strong")) best.set(k, s);
  }
  return [...best.values()];
}
