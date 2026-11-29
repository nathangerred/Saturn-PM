import { describe, expect, it } from "vitest";
import { parseAccumulations } from "@/lib/weather/accumulation-parser";

describe("parseAccumulations", () => {
  it("parses a between/and snow range", () => {
    const r = parseAccumulations("* WHAT...Heavy snow expected. Total snow accumulations between 8 and 12 inches.");
    expect(r).toMatchObject({ snowMinIn: 8, snowMaxIn: 12, iceMaxIn: null });
    expect(r.matches[0].kind).toBe("snow");
  });
  it("parses 'of X to Y inches'", () => {
    expect(parseAccumulations("Total snow accumulations of 3 to 5 inches.")).toMatchObject({ snowMinIn: 3, snowMaxIn: 5 });
  });
  it("parses 'up to' as a max only", () => {
    expect(parseAccumulations("Additional snow accumulations up to 2 inches.")).toMatchObject({ snowMinIn: null, snowMaxIn: 2 });
  });
  it("parses worded ice amounts", () => {
    const r = parseAccumulations("Total ice accumulations of one quarter to one half of an inch.");
    expect(r.iceMaxIn).toBe(0.5);
    expect(r.snowMaxIn).toBeNull();
  });
  it("parses a light glaze", () => {
    expect(parseAccumulations("Ice accumulations of a light glaze.").iceMaxIn).toBeNull(); // no 'inch' unit: unknown, not zero
    expect(parseAccumulations("Ice accumulations of a light glaze to one tenth of an inch.").iceMaxIn).toBe(0.1);
  });
  it("keeps snow and ice separate in mixed text", () => {
    const r = parseAccumulations("Total snow accumulations of 2 to 4 inches. Ice accumulations of a tenth of an inch.");
    expect(r).toMatchObject({ snowMinIn: 2, snowMaxIn: 4, iceMaxIn: 0.1 });
  });
  it("returns nulls (unknown) when no explicit amount exists", () => {
    const r = parseAccumulations("Heavy snow expected. Travel could be very difficult.");
    expect(r).toMatchObject({ snowMinIn: null, snowMaxIn: null, iceMaxIn: null, matches: [] });
  });
  it("ignores wind gust numbers", () => {
    expect(parseAccumulations("Winds gusting as high as 45 mph.").snowMaxIn).toBeNull();
  });
});
