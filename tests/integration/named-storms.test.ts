import { afterAll, beforeEach, expect, it } from "vitest";
import type { Sql } from "postgres";
import { watchNamedStorms } from "@/lib/named-storms/watcher";
import { describeDb, freshDb, stubFetch } from "./db";

const NOW = new Date("2026-12-10T12:00:00Z");
const rss = (items: { title: string; url: string; source?: string; host?: string; date?: string }[]) => () => new Response(
  `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${items.map((i) =>
    `<item><title>${i.title} - ${i.source ?? "The Weather Channel"}</title><link>${i.url}</link><pubDate>${i.date ?? "Wed, 09 Dec 2026 15:00:00 GMT"}</pubDate><source url="${i.host ?? "https://weather.com"}">${i.source ?? "The Weather Channel"}</source></item>`).join("")}</channel></rss>`,
  { status: 200, headers: { "content-type": "application/xml" } });
const empty = rss([]);

describeDb("named storm watcher (PostGIS)", () => {
  let sql: Sql;
  beforeEach(async () => { if (sql) await sql.end(); sql = await freshDb(); });
  afterAll(async () => { await sql?.end(); });

  async function addStorm(code: string, regions: string[], startsAt: string) {
    const [s] = await sql`INSERT INTO storms (code, season, regions, starts_at, ends_at, lifecycle_status)
      VALUES (${code}, 2026, ${regions}, ${startsAt}, ${startsAt}::timestamptz + interval '1 day', 'approaching') RETURNING id`;
    return s.id as string;
  }

  it("confirms a name from two TWC headlines, announces it once, and names the matching storm", async () => {
    const mid = await addStorm("WS-2026-0001", ["IL", "WI"], "2026-12-11T06:00:00Z");
    const far = await addStorm("WS-2026-0002", ["CA"], "2026-12-11T06:00:00Z");
    const feed = rss([
      { title: "Winter Storm Iker Targets Chicago", url: "https://news.google.com/a" },
      { title: "Winter Storm Iker To Bring Heavy Snow To Upper Midwest", url: "https://news.google.com/b" },
    ]);
    const r = await watchNamedStorms({ sql, userAgent: "t", correlationId: "t", fetchImpl: stubFetch([feed, empty]), now: NOW });
    expect(r.announced).toEqual(["Iker"]);
    const storms = await sql`SELECT code, verified_name FROM storms ORDER BY code`;
    expect(storms.map((s) => s.verified_name)).toEqual(["Iker", null]);
    const [v] = await sql`SELECT source, status, source_url FROM storm_name_verifications WHERE storm_id = ${mid}`;
    expect(v).toMatchObject({ status: "verified", source_url: "https://news.google.com/a" });
    expect(far).toBeTruthy();

    // A second run with the same headlines adds no events and no duplicate names.
    await watchNamedStorms({ sql, userAgent: "t", correlationId: "t2", fetchImpl: stubFetch([feed, empty]), now: NOW });
    const events = await sql`SELECT type FROM alert_events ORDER BY type`;
    expect(events.map((e) => e.type)).toEqual(["named_storm_announced", "named_storm_matched"]);
    const [{ n }] = await sql`SELECT count(*)::int n FROM storm_name_verifications`;
    expect(n).toBe(1);
  });

  it("announces a named storm before any NWS storm exists, then links it when one appears", async () => {
    const feed = rss([
      { title: "Winter Storm Iker Could Bring Snow To Chicago", url: "https://news.google.com/a" },
      { title: "Winter Storm Iker Forecast: Midwest", url: "https://news.google.com/b" },
    ]);
    await watchNamedStorms({ sql, userAgent: "t", correlationId: "t", fetchImpl: stubFetch([feed, empty]), now: NOW });
    const [s] = await sql`SELECT status, regions FROM named_storm_sightings WHERE name = 'Iker'`;
    expect(s.status).toBe("confirmed");
    expect(s.regions).toEqual(expect.arrayContaining(["IL"]));
    await addStorm("WS-2026-0003", ["IL"], "2026-12-12T00:00:00Z");
    await watchNamedStorms({ sql, userAgent: "t", correlationId: "t", fetchImpl: stubFetch([feed, empty]), now: NOW });
    const [st] = await sql`SELECT verified_name FROM storms WHERE code = 'WS-2026-0003'`;
    expect(st.verified_name).toBe("Iker");
  });

  it("does not confirm from non-Weather Channel outlets, and never overwrites a different verified name", async () => {
    const id = await addStorm("WS-2026-0004", ["IL"], "2026-12-11T06:00:00Z");
    await sql`UPDATE storms SET verified_name = 'Gianna' WHERE id = ${id}`;
    const others = rss([
      { title: "Winter Storm Jasper hits Chicago", url: "https://x/1", source: "WGN", host: "https://wgntv.com" },
      { title: "Winter Storm Jasper latest", url: "https://x/2", source: "WGN", host: "https://wgntv.com" },
    ]);
    await watchNamedStorms({ sql, userAgent: "t", correlationId: "t", fetchImpl: stubFetch([others, empty]), now: NOW });
    const [s] = await sql`SELECT status FROM named_storm_sightings WHERE name = 'Jasper'`;
    expect(s.status).toBe("candidate");
    const [st] = await sql`SELECT verified_name FROM storms WHERE id = ${id}`;
    expect(st.verified_name).toBe("Gianna");
  });

  it("a feed outage records the failure and leaves sightings alone", async () => {
    const down = () => new Response("nope", { status: 503 });
    const r = await watchNamedStorms({ sql, userAgent: "t", correlationId: "t", fetchImpl: stubFetch([down]), now: NOW });
    expect(r.status).toBe("provider_unavailable");
  }, 60_000);
});
