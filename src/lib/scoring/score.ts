import type { AlertLevel, EventCategory } from "../weather/event-types";
import { COMMERCIAL_CATEGORIES } from "../weather/event-types";
import { DEFAULT_SCORING, type ScoringConfig } from "./config";

export type Phase = "pre_storm" | "during_storm" | "post_storm";
export type Classification = "monitor" | "prepare" | "standard" | "high_priority";
export type TerritoryStatus = "verified" | "validation_required" | "excluded";

export interface ScoringInput {
  eventCategory: EventCategory;
  level: AlertLevel;
  forecastSnowMaxIn: number | null;
  observedSnowIn: number | null;
  forecastIceMaxIn: number | null;
  certainty: string | null;     // CAP certainty: Observed|Likely|Possible|Unlikely|Unknown
  dataAgeMinutes: number | null; // null = unknown freshness
  territory: { status: TerritoryStatus; dealersInside: number; dealersNearby: number };
  marketPriority: number | null; // 1 (highest) .. 5
  overlapRatio: number | null;
  stormStart: number;
  stormEnd: number;
  now: number;
  hasActiveCampaign: boolean;
  /** Verified Weather Channel name, if any. A named storm in territory counts on its own. */
  namedStorm?: string | null;
}

export type Trigger = "named_storm" | "major_snow" | "significant_snow" | "ice";

export interface FactorScore { points: number; max: number; rationale: string; missing?: boolean }
export interface Gate { name: string; pass: boolean; reason: string }

export interface ScoringOutput {
  score: number;
  breakdown: Record<"severity" | "territory" | "confidence" | "market" | "timing", FactorScore>;
  gates: Gate[];
  classification: Classification;
  rawClassification: Classification;
  phase: Phase | null;
  productFocus: "plow" | "spreader" | "both";
  /** Why this is an opportunity. Named-storm and snowfall triggers are kept distinct. */
  triggers: Trigger[];
  recommendedBudgetCents: number;
  requiresManualValidation: boolean;
}

function tier(v: number | null, tiers: { min: number; points: number }[]): number | null {
  if (v == null) return null;
  for (const t of tiers) if (v >= t.min) return t.points;
  return 0;
}

export function phaseFor(start: number, end: number, now: number, c: ScoringConfig): Phase | null {
  const h = 3600_000;
  if (now < start) return start - now <= c.phaseWindowsHours.preStormMax * h ? "pre_storm" : null;
  if (now <= end) return "during_storm";
  return now - end <= c.phaseWindowsHours.postStormMaxDays * 24 * h ? "post_storm" : null;
}

export function scoreOpportunity(i: ScoringInput, c: ScoringConfig = DEFAULT_SCORING): ScoringOutput {
  const W = c.weights;
  const phase = phaseFor(i.stormStart, i.stormEnd, i.now, c);

  // Post-storm relies on observations; a stale forecast is not proof of snowfall.
  const snow = phase === "post_storm" ? i.observedSnowIn : (i.observedSnowIn ?? i.forecastSnowMaxIn);
  const snowPts = tier(snow, c.snowTiersIn);
  const icePts = tier(i.forecastIceMaxIn, c.iceTiersIn);

  // ---- Severity
  let severity: FactorScore;
  if (snowPts == null && icePts == null) {
    // Unknown amounts: modest, level-based credit only. Never favorable.
    const levelCredit = { warning: 0.4, watch: 0.25, advisory: 0.1, statement: 0 }[i.level];
    severity = { points: Math.round(W.severity * levelCredit), max: W.severity, missing: true,
      rationale: `No explicit snow/ice amount${phase === "post_storm" ? " observed" : ""}; ${i.level}-level credit only` };
  } else {
    const best = Math.max(snowPts ?? 0, icePts ?? 0);
    const parts = [snow != null ? `snow ${snow}"` : null, i.forecastIceMaxIn != null ? `ice ${i.forecastIceMaxIn}"` : null].filter(Boolean);
    severity = { points: Math.round(W.severity * best), max: W.severity, rationale: `${parts.join(", ")} (${i.observedSnowIn != null ? "observed" : "forecast"})` };
  }

  // ---- Territory / dealer coverage
  const t = i.territory;
  let terr: FactorScore;
  if (t.status === "excluded") terr = { points: 0, max: W.territory, rationale: "Market excluded for this brand" };
  else if (t.status === "verified") {
    const f = t.dealersInside > 0 ? 1 : t.dealersNearby > 0 ? 0.8 : 0.6;
    terr = { points: Math.round(W.territory * f), max: W.territory, rationale: `Verified territory; ${t.dealersInside} dealer(s) inside, ${t.dealersNearby} nearby` };
  } else {
    const f = t.dealersInside > 0 ? 0.48 : t.dealersNearby > 0 ? 0.32 : 0;
    terr = { points: Math.round(W.territory * f), max: W.territory, missing: true, rationale: "Territory validation required" };
  }

  // ---- Confidence
  const stale = i.dataAgeMinutes == null || i.dataAgeMinutes > c.freshnessMinutes;
  const certMap: Record<string, number> = { Observed: 1, Likely: 0.8, Possible: 0.45, Unlikely: 0.1 };
  let conf: FactorScore;
  if (stale) conf = { points: 0, max: W.confidence, missing: true, rationale: i.dataAgeMinutes == null ? "Data freshness unknown" : `Data is ${i.dataAgeMinutes} min old (limit ${c.freshnessMinutes})` };
  else if (i.observedSnowIn != null) conf = { points: W.confidence, max: W.confidence, rationale: "Observed accumulation" };
  else {
    const f = certMap[i.certainty ?? ""] ?? 0.2;
    conf = { points: Math.round(W.confidence * f), max: W.confidence, missing: !(i.certainty && certMap[i.certainty] != null), rationale: `Certainty: ${i.certainty ?? "unknown"}` };
  }

  // ---- Market priority
  const mp = i.marketPriority;
  const market: FactorScore = mp == null
    ? { points: Math.round(W.market / 3), max: W.market, missing: true, rationale: "Market priority not configured" }
    : { points: Math.round(W.market * ((6 - mp) / 5)), max: W.market, rationale: `Market priority ${mp} of 5` };

  // ---- Timing
  const h = 3600_000;
  let timing: FactorScore;
  if (phase === "pre_storm") {
    const lead = (i.stormStart - i.now) / h;
    const f = lead >= c.phaseWindowsHours.preStormMin ? 1 : lead >= 12 ? 0.6 : 0.3;
    timing = { points: Math.round(W.timing * f), max: W.timing, rationale: `${Math.round(lead)}h lead time` };
  } else if (phase === "during_storm") timing = { points: Math.round(W.timing * 0.6), max: W.timing, rationale: "Storm in progress" };
  else if (phase === "post_storm") timing = { points: Math.round(W.timing * 0.8), max: W.timing, rationale: "Within post-storm window" };
  else timing = { points: Math.round(W.timing * 0.2), max: W.timing, rationale: "Outside campaign windows" };

  const breakdown = { severity, territory: terr, confidence: conf, market, timing };
  const score = Math.max(0, Math.min(100, Object.values(breakdown).reduce((s, f) => s + f.points, 0)));

  const severeEnough = (snow ?? 0) >= c.highPriorityMin.snowIn || (i.forecastIceMaxIn ?? 0) >= c.highPriorityMin.iceIn;
  const rawClassification: Classification =
    score >= c.classification.highPriority ? (severeEnough ? "high_priority" : "standard")
    : score >= c.classification.standard ? "standard"
    : score >= c.classification.prepare ? "prepare" : "monitor";

  // ---- Eligibility gates
  const named = !!i.namedStorm;
  const evidence = named || (snow ?? 0) >= c.minEvidence.snowIn || (i.forecastIceMaxIn ?? 0) >= c.minEvidence.iceIn ||
    (snow == null && i.forecastIceMaxIn == null && i.level === "warning" && phase !== "post_storm");
  const gates: Gate[] = [
    { name: "data_freshness", pass: !stale, reason: conf.rationale },
    { name: "weather_evidence", pass: COMMERCIAL_CATEGORIES.has(i.eventCategory) && evidence,
      reason: COMMERCIAL_CATEGORIES.has(i.eventCategory) ? (evidence ? (named && (snow ?? 0) < c.minEvidence.snowIn ? `Named storm (Winter Storm ${i.namedStorm})` : "Meets minimum snow/ice evidence") : `Below ${c.minEvidence.snowIn}" snow / ${c.minEvidence.iceIn}" ice`) : `Category ${i.eventCategory} is not snow/ice` },
    { name: "brand_eligibility", pass: t.status !== "excluded", reason: t.status === "excluded" ? "Brand excluded from market" : t.status === "verified" ? "Verified" : "Not excluded; territory unverified" },
    { name: "geographic_relevance", pass: i.overlapRatio != null && i.overlapRatio >= c.minOverlapRatio, reason: i.overlapRatio == null ? "Overlap unknown" : `${Math.round(i.overlapRatio * 100)}% overlap (min ${Math.round(c.minOverlapRatio * 100)}%)` },
    { name: "duplicate_campaign", pass: !i.hasActiveCampaign, reason: i.hasActiveCampaign ? "Active campaign already exists" : "No active campaign" },
    { name: "phase_window", pass: phase !== null, reason: phase ?? "Outside pre/during/post windows" },
  ];
  const allPass = gates.every((g) => g.pass);
  // A named storm that passes every gate is at least a standard opportunity.
  const floored: Classification = named && (rawClassification === "monitor" || rawClassification === "prepare") ? "standard" : rawClassification;
  const classification: Classification = allPass ? floored
    : rawClassification === "monitor" && !named ? "monitor" : "prepare";

  const triggers: Trigger[] = [];
  if (named) triggers.push("named_storm");
  if ((snow ?? 0) >= c.highPriorityMin.snowIn) triggers.push("major_snow");
  else if ((snow ?? 0) >= c.minEvidence.snowIn) triggers.push("significant_snow");
  if ((i.forecastIceMaxIn ?? 0) >= c.minEvidence.iceIn) triggers.push("ice");

  const productFocus = (i.forecastIceMaxIn ?? 0) >= c.minEvidence.iceIn && (snow ?? 0) < c.minEvidence.snowIn ? "spreader"
    : (i.forecastIceMaxIn ?? 0) >= c.minEvidence.iceIn ? "both" : "plow";

  return {
    score, breakdown, gates, classification, rawClassification, phase, productFocus, triggers,
    recommendedBudgetCents: c.budgetCents[classification],
    requiresManualValidation: !allPass || t.status !== "verified" || Object.values(breakdown).some((f) => f.missing),
  };
}
