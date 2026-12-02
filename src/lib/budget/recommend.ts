/**
 * Per-storm budget RECOMMENDATION with plain-language rationale.
 *
 * Never an authorization: a person decides. Applies per brand campaign.
 * Inputs are significance (named storm, impact tier) and addressable market
 * (estimated residents inside the storm footprint). Area is reported for
 * context and targeting choice; it does not raise spend by itself, because a
 * large empty area is not a large market.
 */
export interface BudgetInput {
  tier: "minor" | "significant" | "major" | null;
  tierReasons: string[];
  namedStorm: string | null;
  estPopulation: number | null;
  areaKm2: number | null;
  regions: string[];
}

export interface BudgetConfig {
  baseCents: { namedMajor: number; major: number; named: number; significant: number };
  /** Population bands, ascending. adjustCents is added to the base; skip means no spend recommended. */
  marketBands: { below: number; adjustCents: number; skip?: boolean; label: string }[];
  minCents: number;
  maxCents: number;
  roundToCents: number;
  /** At or above this many residents, a ZIP list is suggested; below, dealer pins with radius. */
  zipListAbove: number;
}

export const DEFAULT_BUDGET: BudgetConfig = {
  baseCents: { namedMajor: 45_000, major: 40_000, named: 35_000, significant: 30_000 },
  marketBands: [
    { below: 50_000, adjustCents: 0, skip: true, label: "too small for a geotargeted campaign" },
    { below: 250_000, adjustCents: -5_000, label: "small market" },
    { below: 1_000_000, adjustCents: 0, label: "mid-size market" },
    { below: 3_000_000, adjustCents: 5_000, label: "large market" },
    { below: Infinity, adjustCents: 10_000, label: "very large market" },
  ],
  minCents: 30_000,
  maxCents: 50_000,
  roundToCents: 5_000,
  zipListAbove: 250_000,
};

export interface BudgetRecommendation {
  cents: number;
  headline: string;
  rationale: { factor: "significance" | "market" | "geography" | "efficiency" | "note"; text: string }[];
}

const fmtPeople = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}K` : String(n));
const fmtUsd = (c: number) => `$${(c / 100).toLocaleString("en-US")}`;

export function recommendBudget(i: BudgetInput, c: BudgetConfig = DEFAULT_BUDGET): BudgetRecommendation {
  const rationale: BudgetRecommendation["rationale"] = [];
  const named = !!i.namedStorm;
  const major = i.tier === "major";
  const significant = i.tier === "significant";

  if (named) rationale.push({ factor: "significance", text: `Named by The Weather Channel: Winter Storm ${i.namedStorm}` });
  if (major || significant) rationale.push({ factor: "significance", text: `${major ? "Major" : "Significant"} storm: ${i.tierReasons.join("; ")}` });
  if (!named && !major && !significant) {
    return {
      cents: 0,
      headline: "No spend recommended",
      rationale: [{ factor: "significance", text: "Minor event (under 4 inches, no warning, not named). Monitor only." }],
    };
  }
  let cents = named && major ? c.baseCents.namedMajor : major ? c.baseCents.major : named ? c.baseCents.named : c.baseCents.significant;

  if (i.areaKm2 != null) {
    const sqmi = Math.round(i.areaKm2 / 2.58999);
    rationale.push({ factor: "geography", text: `${sqmi.toLocaleString("en-US")} sq mi across ${i.regions.join(", ") || "unresolved regions"}` });
  }

  if (i.estPopulation == null) {
    rationale.push({ factor: "market", text: "Population not available for this area; recommendation reflects significance only" });
  } else {
    const band = c.marketBands.find((b) => i.estPopulation! < b.below)!;
    rationale.push({ factor: "market", text: `About ${fmtPeople(i.estPopulation)} residents in the affected area (${band.label})` });
    if (band.skip) {
      return {
        cents: 0,
        headline: "No spend recommended",
        rationale: [...rationale, { factor: "note", text: "Addressable market is too small for an efficient geotargeted campaign" }],
      };
    }
    cents += band.adjustCents;
  }

  cents = Math.min(c.maxCents, Math.max(c.minCents, Math.round(cents / c.roundToCents) * c.roundToCents));

  if (i.estPopulation) {
    rationale.push({ factor: "efficiency", text: `${fmtUsd(cents)} is about $${(cents / 100 / (i.estPopulation / 1000)).toFixed(2)} per 1,000 residents` });
    rationale.push({ factor: "note", text: i.estPopulation >= c.zipListAbove ? "Targeting: ZIP list of the affected area" : "Targeting: dealer pins with radius" });
  }
  rationale.push({ factor: "note", text: "Per brand campaign. A recommendation, not authorized spend." });
  return { cents, headline: `Recommend ${fmtUsd(cents)}`, rationale };
}
