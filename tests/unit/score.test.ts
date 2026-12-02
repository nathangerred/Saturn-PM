import { describe, expect, it } from "vitest";
import { scoreOpportunity, type ScoringInput } from "@/lib/scoring/score";

const H = 3600_000;
const NOW = 1_000 * H;
const base: ScoringInput = {
  eventCategory: "winter_storm", level: "warning", forecastSnowMaxIn: 10, observedSnowIn: null, forecastIceMaxIn: null,
  certainty: "Likely", dataAgeMinutes: 20, territory: { status: "verified", dealersInside: 3, dealersNearby: 2 },
  marketPriority: 1, overlapRatio: 0.6, stormStart: NOW + 36 * H, stormEnd: NOW + 60 * H, now: NOW, hasActiveCampaign: false,
};
const s = (o: Partial<ScoringInput>) => scoreOpportunity({ ...base, ...o });

describe("scoreOpportunity", () => {
  it("classifies a strong, verified, fresh pre-storm event as high priority with $500", () => {
    const r = s({});
    expect(r.phase).toBe("pre_storm");
    expect(r.classification).toBe("high_priority");
    expect(r.recommendedBudgetCents).toBe(50_000);
    expect(r.gates.every((g) => g.pass)).toBe(true);
    expect(r.score).toBe(Object.values(r.breakdown).reduce((t, f) => t + f.points, 0));
  });
  it("standard opportunity at 4-8 inches", () => {
    const r = s({ forecastSnowMaxIn: 6, marketPriority: 3 });
    expect(r.classification).toBe("standard");
    expect(r.recommendedBudgetCents).toBe(30_000);
  });
  it("high priority requires 8+ inches or 0.25+ inches of ice", () => {
    expect(s({ forecastSnowMaxIn: 7.9 }).classification).toBe("standard");
    expect(s({ forecastSnowMaxIn: 8 }).classification).toBe("high_priority");
  });
  it("exact threshold boundaries", () => {
    // 4" is the minimum evidence; 3.9" is not.
    expect(s({ forecastSnowMaxIn: 4 }).gates.find((g) => g.name === "weather_evidence")!.pass).toBe(true);
    expect(s({ forecastSnowMaxIn: 3.9, level: "advisory" }).gates.find((g) => g.name === "weather_evidence")!.pass).toBe(false);
  });
  it("significant ice alone produces a spreader-focused opportunity", () => {
    const r = s({ eventCategory: "ice_storm", forecastSnowMaxIn: null, forecastIceMaxIn: 0.5 });
    expect(r.productFocus).toBe("spreader");
    expect(r.gates.find((g) => g.name === "weather_evidence")!.pass).toBe(true);
    expect(["standard", "high_priority"]).toContain(r.classification);
  });
  it("missing territory data requires validation and caps credit", () => {
    const r = s({ territory: { status: "validation_required", dealersInside: 0, dealersNearby: 0 } });
    expect(r.breakdown.territory.points).toBe(0);
    expect(r.breakdown.territory.missing).toBe(true);
    expect(r.requiresManualValidation).toBe(true);
  });
  it("stale data fails the freshness gate, zeroes confidence and withholds budget", () => {
    const r = s({ dataAgeMinutes: 500 });
    expect(r.gates.find((g) => g.name === "data_freshness")!.pass).toBe(false);
    expect(r.breakdown.confidence.points).toBe(0);
    expect(r.recommendedBudgetCents).toBe(0);
    expect(["prepare", "monitor"]).toContain(r.classification);
  });
  it("unknown freshness is treated as stale, not fresh", () => {
    expect(s({ dataAgeMinutes: null }).gates.find((g) => g.name === "data_freshness")!.pass).toBe(false);
  });
  it("low confidence lowers score", () => {
    expect(s({ certainty: "Possible" }).score).toBeLessThan(s({}).score);
  });
  it("missing snow amounts are never scored favorably", () => {
    const unknown = s({ forecastSnowMaxIn: null });
    const twoInches = s({ forecastSnowMaxIn: 2 });
    expect(unknown.breakdown.severity.missing).toBe(true);
    expect(unknown.breakdown.severity.points).toBeLessThan(s({ forecastSnowMaxIn: 6 }).breakdown.severity.points);
    expect(twoInches.breakdown.severity.points).toBeLessThanOrEqual(unknown.breakdown.severity.points + 5);
  });
  it("prevents duplicate campaigns", () => {
    const r = s({ hasActiveCampaign: true });
    expect(r.gates.find((g) => g.name === "duplicate_campaign")!.pass).toBe(false);
    expect(r.recommendedBudgetCents).toBe(0);
  });
  it("a forecast reduction lowers the score", () => {
    expect(s({ forecastSnowMaxIn: 3 }).score).toBeLessThan(s({ forecastSnowMaxIn: 10 }).score);
  });
  it("post-storm requires observations; stale forecast is not proof", () => {
    const post = { stormStart: NOW - 48 * H, stormEnd: NOW - 24 * H };
    const noObs = s({ ...post });
    expect(noObs.phase).toBe("post_storm");
    expect(noObs.breakdown.severity.missing).toBe(true);
    expect(noObs.gates.find((g) => g.name === "weather_evidence")!.pass).toBe(false);
    const withObs = s({ ...post, observedSnowIn: 9 });
    expect(withObs.gates.find((g) => g.name === "weather_evidence")!.pass).toBe(true);
  });
  it("excluded markets get no budget", () => {
    const r = s({ territory: { status: "excluded", dealersInside: 0, dealersNearby: 0 } });
    expect(r.recommendedBudgetCents).toBe(0);
  });
  it("non-snow categories fail the evidence gate", () => {
    expect(s({ eventCategory: "extreme_cold" }).gates.find((g) => g.name === "weather_evidence")!.pass).toBe(false);
  });

  it("a named storm in territory counts even below snowfall thresholds, and is labelled", () => {
    const r = s({ forecastSnowMaxIn: 3, level: "advisory", certainty: "Possible", namedStorm: "Fern" });
    expect(r.gates.find((g) => g.name === "weather_evidence")!.pass).toBe(true);
    expect(r.classification).toBe("standard");
    expect(r.recommendedBudgetCents).toBe(30_000);
    expect(r.triggers).toEqual(["named_storm"]);
  });
  it("named storms still respect other gates (excluded territory, stale data)", () => {
    expect(s({ namedStorm: "Fern", territory: { status: "excluded", dealersInside: 0, dealersNearby: 0 } }).recommendedBudgetCents).toBe(0);
    expect(s({ namedStorm: "Fern", dataAgeMinutes: 999 }).recommendedBudgetCents).toBe(0);
  });
  it("distinguishes snowfall triggers from named-storm triggers", () => {
    expect(s({ forecastSnowMaxIn: 10 }).triggers).toEqual(["major_snow"]);
    expect(s({ forecastSnowMaxIn: 5 }).triggers).toEqual(["significant_snow"]);
    expect(s({ forecastSnowMaxIn: 10, namedStorm: "Fern" }).triggers).toEqual(["named_storm", "major_snow"]);
  });
});
