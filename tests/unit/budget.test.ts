import { describe, expect, it } from "vitest";
import { recommendBudget, type BudgetInput } from "@/lib/budget/recommend";

const base: BudgetInput = { tier: "major", tierReasons: ['10" snow forecast'], namedStorm: null, estPopulation: 800_000, areaKm2: 20_000, regions: ["WI"] };
const r = (o: Partial<BudgetInput>) => recommendBudget({ ...base, ...o });

describe("recommendBudget", () => {
  it("minor events get no recommendation", () => {
    expect(r({ tier: "minor" }).cents).toBe(0);
  });
  it("orders by significance at the same market size", () => {
    const sig = r({ tier: "significant" }).cents;
    const named = r({ tier: "significant", namedStorm: "Iker" }).cents;
    const maj = r({}).cents;
    const namedMaj = r({ namedStorm: "Iker" }).cents;
    expect([sig, named, maj, namedMaj]).toEqual([30_000, 35_000, 40_000, 45_000]);
  });
  it("a named storm counts even when snowfall is minor", () => {
    expect(r({ tier: "minor", namedStorm: "Iker" }).cents).toBe(35_000);
  });
  it("adjusts for addressable market and stays within $300 to $500", () => {
    expect(r({ estPopulation: 150_000 }).cents).toBe(35_000);
    expect(r({ estPopulation: 4_000_000, namedStorm: "Iker" }).cents).toBe(50_000);
    expect(r({ tier: "significant", estPopulation: 150_000 }).cents).toBe(30_000);
  });
  it("skips tiny markets", () => {
    const x = r({ estPopulation: 20_000 });
    expect(x.cents).toBe(0);
    expect(x.rationale.map((y) => y.text).join(" ")).toMatch(/too small/);
  });
  it("large area alone does not raise spend", () => {
    expect(r({ areaKm2: 500_000 }).cents).toBe(r({ areaKm2: 5_000 }).cents);
  });
  it("explains itself", () => {
    const text = r({ namedStorm: "Iker" }).rationale.map((y) => y.text).join(" | ");
    expect(text).toMatch(/Winter Storm Iker/);
    expect(text).toMatch(/800K residents/);
    expect(text).toMatch(/sq mi across WI/);
    expect(text).toMatch(/per 1,000 residents/);
    expect(text).toMatch(/not authorized spend/);
  });
  it("unknown population falls back to significance only, and says so", () => {
    const x = r({ estPopulation: null });
    expect(x.cents).toBe(40_000);
    expect(x.rationale.some((y) => /not available/.test(y.text))).toBe(true);
  });
});
