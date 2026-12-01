import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseAccumulations } from "@/lib/weather/accumulation-parser";
import { normalizeNwsFeature } from "@/lib/weather/nws/normalize";

// Sentences copied from live api.weather.gov alerts retrieved 2026-12-01.
describe("parseAccumulations on real NWS wording", () => {
  it("'around X to Y inches'", () => {
    expect(parseAccumulations("* WHAT...Snow expected. Total snow accumulations around 1 to\n3 inches.")).toMatchObject({ snowMinIn: 1, snowMaxIn: 3, elevationDependent: false });
  });
  it("line breaks inside a range", () => {
    expect(parseAccumulations("Total snow accumulations of 7\nto 13 inches.")).toMatchObject({ snowMinIn: 7, snowMaxIn: 13 });
  });
  it("uses the lowest elevation tier, not the mountain maximum", () => {
    const r = parseAccumulations("Total snow accumulations between 14\nand 20 inches above 9000 feet; between 5 and 10 inches above 8000\nfeet; up to 4 inches above 7000 feet.");
    expect(r).toMatchObject({ snowMaxIn: 4, snowMinIn: null, elevationDependent: true, snowHighElevationMaxIn: 20 });
  });
  it("two elevation tiers", () => {
    const r = parseAccumulations("Total snow accumulations between 8 and 15\ninches above 8500 feet; between 3 and 8 inches above 7000 feet.");
    expect(r).toMatchObject({ snowMinIn: 3, snowMaxIn: 8, elevationDependent: true, snowHighElevationMaxIn: 15 });
  });
  it("unqualified amount wins over 'higher amounts above N feet'", () => {
    const r = parseAccumulations("Total snow accumulations\naround 5 to 10 inches, with higher amounts of 8 to 16 inches above\n9000 feet.");
    expect(r).toMatchObject({ snowMinIn: 5, snowMaxIn: 10, elevationDependent: true, snowHighElevationMaxIn: 16 });
  });
  it("'between X to Y' plus a localized maximum", () => {
    const r = parseAccumulations("Total snow accumulations between 2 to 4 inches & up to 6 inches in\nthe Southeastern Nulato Hills.");
    expect(r).toMatchObject({ snowMinIn: 2, snowMaxIn: 6 });
  });
});

describe("location-specific amounts", () => {
  it("flags alerts that give different amounts per place", () => {
    const r = parseAccumulations("From north of Seward to the Hope Cutoff and Girdwood, total snow accumulations between 4 and 7 inches. For Turnagain Pass, total snow accumulations between 8 and 12 inches. For Portage, total snow accumulations between 10 and 15 inches.");
    expect(r).toMatchObject({ snowMaxIn: 15, locationVaries: true, elevationDependent: false });
  });
  it("does not flag a single statement", () => {
    expect(parseAccumulations("Total snow accumulations between 4 and 7 inches.").locationVaries).toBe(false);
  });
});

describe("recorded live NWS feed", () => {
  const dir = path.join(__dirname, "..", "fixtures", "recorded");
  const files = readdirSync(dir).filter((f) => f.startsWith("nws-alerts-active-winter."));
  it.each(files)("%s normalizes without rejections", (file) => {
    const { body } = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
    const results = body.features.map(normalizeNwsFeature);
    expect(results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(results.length).toBeGreaterThan(0);
  });
});
