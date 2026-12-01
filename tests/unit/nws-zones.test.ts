import { describe, expect, it } from "vitest";
import { ugcFromAttributes } from "@/lib/geo/nws-zones";

describe("ugcFromAttributes", () => {
  it("builds forecast zone UGC codes from STATE + ZONE", () => {
    expect(ugcFromAttributes("nws_forecast_zone", { STATE: "WI", ZONE: "066", NAME: "Milwaukee" })).toEqual({ code: "WIZ066", name: "Milwaukee", region: "WI" });
  });
  it("builds county UGC codes from STATE + last three FIPS digits", () => {
    expect(ugcFromAttributes("nws_county_zone", { STATE: "WI", FIPS: "55079", COUNTYNAME: "Milwaukee" })).toEqual({ code: "WIC079", name: "Milwaukee", region: "WI" });
  });
  it("rejects malformed rows instead of guessing", () => {
    expect(ugcFromAttributes("nws_forecast_zone", { STATE: "WI", ZONE: "66" })).toBeNull();
    expect(ugcFromAttributes("nws_county_zone", { STATE: "", FIPS: "55079" })).toBeNull();
  });
});
