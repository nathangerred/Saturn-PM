import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { confirmCandidate, extractMentions, summarize, type Headline } from "@/lib/named-storms/extract";
import { parseGoogleNewsRss } from "@/lib/named-storms/google-news";
import { extractRegions } from "@/lib/named-storms/regions";

const twc = (title: string, url = title): Headline => ({ title: `${title} - The Weather Channel`, url, publishedAt: "2026-01-20T12:00:00.000Z", source: "The Weather Channel", sourceUrl: "https://weather.com" });

describe("recorded Google News feed (Weather Channel headlines, Jan to mid-Mar 2026)", () => {
  const xml = readFileSync(path.join(__dirname, "..", "fixtures", "recorded", "gnews-twc-winter-2026-01-01_to_2026-03-15.xml"), "utf8");
  const parsed = parseGoogleNewsRss(xml);
  it("parses every item with publisher metadata", () => {
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.headlines.length).toBe(31);
    expect(parsed.headlines.every((h) => h.sourceUrl === "https://weather.com")).toBe(true);
  });
  it("finds last season's real names and drops title-case verbs", () => {
    if (!parsed.ok) throw new Error("parse failed");
    const names = summarize(extractMentions(parsed.headlines)).map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(["Fern", "Gianna", "Hernando"]));
    for (const bad of ["To", "Spreads", "Slams", "Targets", "Shifting", "Deaths", "Set", "Makes"]) expect(names).not.toContain(bad);
  });
  it("confirms Fern from multiple Weather Channel headlines", () => {
    if (!parsed.ok) throw new Error("parse failed");
    const fern = summarize(extractMentions(parsed.headlines)).find((c) => c.name === "Fern")!;
    expect(confirmCandidate(fern, new Set()).confirmed).toBe(true);
    expect(fern.regions).toEqual(expect.arrayContaining(["GA", "SC"])); // "Southeast" in headlines
  });
});

describe("extractMentions", () => {
  it("strips the publisher suffix and ignores non-name words", () => {
    const m = extractMentions([twc("Winter Storm Slams Midwest"), twc("Winter Storm Iker Targets Chicago")]);
    expect(m.map((x) => x.name)).toEqual(["Iker"]);
    expect(m[0].headline.title).toBe("Winter Storm Iker Targets Chicago");
  });
  it("marks only weather.com items as Weather Channel", () => {
    const m = extractMentions([{ ...twc("Winter Storm Iker arrives"), source: "WGN", sourceUrl: "https://wgntv.com" }]);
    expect(m[0].isTwc).toBe(false);
  });
});

describe("confirmCandidate", () => {
  const sum = (headlines: Headline[]) => summarize(extractMentions(headlines))[0];
  it("needs a Weather Channel headline: other outlets alone never confirm", () => {
    const c = sum([{ ...twc("Winter Storm Iker arrives"), source: "WGN", sourceUrl: "https://wgntv.com" }]);
    expect(confirmCandidate(c, new Set(["Iker"])).confirmed).toBe(false);
  });
  it("one TWC headline confirms when the name is on the season list", () => {
    expect(confirmCandidate(sum([twc("Winter Storm Iker arrives")]), new Set(["Iker"])).confirmed).toBe(true);
  });
  it("one TWC headline with an unlisted name waits for a second", () => {
    expect(confirmCandidate(sum([twc("Winter Storm Iker arrives")]), new Set()).confirmed).toBe(false);
    expect(confirmCandidate(sum([twc("Winter Storm Iker arrives", "a"), twc("Winter Storm Iker buries Buffalo", "b")]), new Set()).confirmed).toBe(true);
  });
});

describe("extractRegions", () => {
  it("maps regions, states and cities, longest phrase first", () => {
    expect(extractRegions("Snow for West Virginia and the Upper Midwest").terms).toEqual(["upper midwest", "west virginia"]);
    expect(extractRegions("Chicago to Boston").codes).toEqual(["IL", "MA"]);
  });
  it("does not match inside words", () => {
    expect(extractRegions("Northwesterly winds").codes).toEqual([]);
  });
  it("treats Washington, D.C. as DC and Washington alone as the state", () => {
    expect(extractRegions("Washington, D.C. snow").codes).toEqual(["DC"]);
    expect(extractRegions("Snow in Washington state").codes).toEqual(["WA"]);
  });
});
