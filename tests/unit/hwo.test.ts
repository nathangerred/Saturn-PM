import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseHwo } from "@/lib/early-signals/hwo";
import { parseUgc } from "@/lib/early-signals/ugc";

describe("parseUgc", () => {
  it("expands ranges and inherits prefixes (live KRNK example)", () => {
    const z = parseUgc("NCZ001>006-018>020-VAZ007-009>020-022>024-032>035-043>047-058-059-WVZ042>044-507-508-030130-");
    expect(z).toContain("NCZ001");
    expect(z).toContain("NCZ006");
    expect(z).toContain("NCZ019");
    expect(z).toContain("VAZ059");
    expect(z).toContain("WVZ508");
    expect(z).not.toContain("WVZ030");
    expect(z.filter((c) => c.startsWith("NC")).length).toBe(9);
  });
});

const product = (days: string) => `000
FLUS43 KMKX 020900
HWOMKX

Hazardous Weather Outlook
National Weather Service Milwaukee/Sullivan WI

WIZ046-047-056-057-062>065-030900-
Sheboygan-Washington-Ozaukee-

.DAY ONE...Today and Tonight.

No hazardous weather is expected at this time.

.DAYS TWO THROUGH SEVEN...Thursday through Tuesday.

${days}

.SPOTTER INFORMATION STATEMENT...

Spotter activation is not expected at this time.

$$`;

describe("parseHwo", () => {
  it("finds a strong winter storm signal in days 2-7 with its zones", () => {
    const s = parseHwo(product("A significant winter storm may bring heavy snow and strong winds Saturday into Sunday. Travel could become very difficult."));
    const ws = s.find((x) => x.hazard === "winter_storm")!;
    expect(ws).toMatchObject({ period: "days_two_through_seven", strength: "strong" });
    expect(ws.zoneCodes).toEqual(expect.arrayContaining(["WIZ046", "WIZ062", "WIZ065"]));
    expect(s.find((x) => x.hazard === "heavy_snow")?.strength).toBe("strong");
  });
  it("ignores negated and low-probability statements", () => {
    expect(parseHwo(product("The probability for widespread hazardous weather is low."))).toEqual([]);
    expect(parseHwo(product("No winter storm is expected this week."))).toEqual([]);
  });
  it("ignores light snow, including the live KPUB wording", () => {
    expect(parseHwo(product("Light accumulating snow is possible Friday."))).toEqual([]);
    expect(parseHwo(product("Snow accumulations initially are expected to be light."))).toEqual([]);
  });
  it("marks plain accumulating snow as weak, and heavy snow as strong", () => {
    expect(parseHwo(product("Accumulating snow is possible Friday."))).toEqual([expect.objectContaining({ strength: "weak" })]);
    expect(parseHwo(product("Light snow Friday may become heavy snow Saturday."))).toEqual([expect.objectContaining({ hazard: "heavy_snow", strength: "strong" })]);
  });
  it("parses the recorded live KRNK outlook with no hazards", () => {
    const text = JSON.parse(readFileSync(path.join(__dirname, "..", "fixtures", "recorded", "nws-hwo-krnk-2026-12-02.json"), "utf8")).productText;
    expect(parseHwo(text)).toEqual([]);
  });
});
