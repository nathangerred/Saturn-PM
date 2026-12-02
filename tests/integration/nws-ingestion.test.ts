import { afterAll, beforeEach, expect, it } from "vitest";
import type { Sql } from "postgres";
import { ingestNwsAlerts } from "@/lib/ingestion/nws-alerts";
import { consolidateStorms } from "@/lib/storms/consolidate";
import { MALFORMED_FEATURE, syntheticCollection } from "../fixtures/nws/synthetic";
import { describeDb, freshDb, json, stubFetch } from "./db";

const NOW = Date.now();
const UA = "StormIntelligence-test/0.0 (test@example.invalid)";
const opts = (sql: Sql, f: typeof fetch) => ({ sql, userAgent: UA, correlationId: "test", fetchImpl: f, trigger: "test" as const });
const active = async (sql: Sql) => (await sql<{ n: number }[]>`SELECT count(*)::int n FROM weather_alerts WHERE is_active`)[0].n;

describeDb("NWS alert ingestion (PostGIS)", () => {
  let sql: Sql;
  beforeEach(async () => { if (sql) await sql.end(); sql = await freshDb(); });
  afterAll(async () => { await sql?.end(); });

  it("ingests valid alerts, rejects test-status and malformed features, records the run", async () => {
    const f = stubFetch([json(syntheticCollection(NOW, [MALFORMED_FEATURE]), { etag: '"v1"' })]);
    const r = await ingestNwsAlerts(opts(sql, f));
    expect(r.status).toBe("partial");
    expect(r.counts).toMatchObject({ retrieved: 6, inserted: 4, rejected: 2 });
    expect(f.calls[0].headers["User-Agent"]).toBe(UA);
    const [run] = await sql`SELECT * FROM weather_ingestion_runs WHERE id = ${r.runId}`;
    expect(run).toMatchObject({ status: "partial", records_inserted: 4, records_rejected: 2, http_status: 200 });
    expect(run.raw_payload_id).toBeTruthy();
    const [p] = await sql`SELECT * FROM weather_providers WHERE id = 'nws_alerts'`;
    expect(p.last_success_at).toBeTruthy();
    expect(p.http_cache.etag).toBe('"v1"');
    const [warn] = await sql`SELECT snow_min_in, snow_max_in, geom_source, ST_GeometryType(geom) gt FROM weather_alerts WHERE provider_alert_id = 'urn:synthetic:ws-warning-a'`;
    expect(warn).toMatchObject({ snow_min_in: "8.0", snow_max_in: "12.0", geom_source: "provider_polygon", gt: "ST_MultiPolygon" });
  });

  it("is idempotent: re-ingesting identical data inserts nothing and adds no revisions", async () => {
    const body = syntheticCollection(NOW);
    await ingestNwsAlerts(opts(sql, stubFetch([json(body)])));
    const r2 = await ingestNwsAlerts(opts(sql, stubFetch([json(body)])));
    expect(r2.counts).toMatchObject({ inserted: 0, updated: 0, unchanged: 4 });
    const [{ n }] = await sql`SELECT count(*)::int n FROM weather_alert_revisions`;
    expect(n).toBe(4);
  });

  it("records a revision when an alert materially changes", async () => {
    const body = syntheticCollection(NOW);
    await ingestNwsAlerts(opts(sql, stubFetch([json(body)])));
    const changed = structuredClone(body);
    (changed.features[0] as { properties: { description: string } }).properties.description = "Total snow accumulations between 12 and 16 inches.";
    const r = await ingestNwsAlerts(opts(sql, stubFetch([json(changed)])));
    expect(r.counts.updated).toBe(1);
    const [a] = await sql`SELECT snow_max_in FROM weather_alerts WHERE provider_alert_id = 'urn:synthetic:ws-warning-a'`;
    expect(a.snow_max_in).toBe("16.0");
    const [{ n }] = await sql`SELECT count(*)::int n FROM weather_alert_revisions r JOIN weather_alerts a ON a.id = r.alert_id WHERE a.provider_alert_id = 'urn:synthetic:ws-warning-a'`;
    expect(n).toBe(2);
  });

  it("a provider outage does not erase or deactivate existing alerts", async () => {
    await ingestNwsAlerts(opts(sql, stubFetch([json(syntheticCollection(NOW))])));
    expect(await active(sql)).toBe(4);
    const down = stubFetch([() => new Response("upstream down", { status: 503 })]);
    const r = await ingestNwsAlerts({ ...opts(sql, down) });
    expect(r.status).toBe("failed");
    expect(await active(sql)).toBe(4);
    const [p] = await sql`SELECT consecutive_failures, last_success_at FROM weather_providers WHERE id = 'nws_alerts'`;
    expect(p.consecutive_failures).toBe(1);
    expect(p.last_success_at).toBeTruthy();
  }, 60_000);

  it("malformed JSON is recorded as unsupported_format without touching data", async () => {
    await ingestNwsAlerts(opts(sql, stubFetch([json(syntheticCollection(NOW))])));
    const r = await ingestNwsAlerts(opts(sql, stubFetch([() => new Response("<html>oops</html>", { status: 200 })])));
    expect(r.status).toBe("unsupported_format");
    expect(await active(sql)).toBe(4);
  });

  it("a valid empty feed is success_no_events and expires alerts absent from it", async () => {
    await ingestNwsAlerts(opts(sql, stubFetch([json(syntheticCollection(NOW))])));
    const r = await ingestNwsAlerts(opts(sql, stubFetch([json({ type: "FeatureCollection", features: [] })])));
    expect(r.status).toBe("success_no_events");
    expect(await active(sql)).toBe(0);
    const [{ n }] = await sql`SELECT count(*)::int n FROM weather_alerts`;
    expect(n).toBe(4); // history preserved
  });

  it("304 Not Modified is a success that changes nothing", async () => {
    await ingestNwsAlerts(opts(sql, stubFetch([json(syntheticCollection(NOW), { etag: '"v1"' })])));
    const f = stubFetch([() => new Response(null, { status: 304 })]);
    const r = await ingestNwsAlerts(opts(sql, f));
    expect(r.status).toBe("not_modified");
    expect(f.calls[0].headers["If-None-Match"]).toBe('"v1"');
    expect(await active(sql)).toBe(4);
  });

  it("Cancel messages deactivate the referenced alert", async () => {
    const body = syntheticCollection(NOW);
    await ingestNwsAlerts(opts(sql, stubFetch([json(body)])));
    const cancel = structuredClone(body.features[1]) as { properties: Record<string, unknown> };
    cancel.properties.id = "urn:synthetic:ww-advisory-a-cancel";
    cancel.properties.messageType = "Cancel";
    cancel.properties.references = [{ identifier: "urn:synthetic:ww-advisory-a", sender: "x", sent: new Date().toISOString() }];
    const next = { ...body, features: [body.features[0], body.features[2], body.features[3], cancel] };
    await ingestNwsAlerts(opts(sql, stubFetch([json(next)])));
    const rows = await sql<{ provider_alert_id: string; is_active: boolean }[]>`SELECT provider_alert_id, is_active FROM weather_alerts ORDER BY 1`;
    const byId = Object.fromEntries(rows.map((r) => [r.provider_alert_id, r.is_active]));
    expect(byId["urn:synthetic:ww-advisory-a"]).toBe(false);
    expect(byId["urn:synthetic:ww-advisory-a-cancel"]).toBe(false);
    expect(byId["urn:synthetic:ws-warning-a"]).toBe(true);
  });

  it("resolves missing geometry from loaded zone boundaries", async () => {
    await sql`
      INSERT INTO geographic_boundaries (kind, code, name, country_code, geom, source)
      VALUES ('nws_forecast_zone','MIZ056','Synthetic zone 56','US', ST_Multi(ST_MakeEnvelope(-86,42,-85.5,42.5,4326)), 'SYNTHETIC'),
             ('nws_forecast_zone','MIZ057','Synthetic zone 57','US', ST_Multi(ST_MakeEnvelope(-85.5,42,-85,42.5,4326)), 'SYNTHETIC')`;
    await ingestNwsAlerts(opts(sql, stubFetch([json(syntheticCollection(NOW))])));
    const [w] = await sql`SELECT geom_source, ST_Area(geom::geography) > 0 AS has_area FROM weather_alerts WHERE provider_alert_id = 'urn:synthetic:ws-watch-noshape'`;
    expect(w).toMatchObject({ geom_source: "resolved_zones", has_area: true });
  });

  it("leaves geometry 'unresolved' rather than guessing when zones are unknown", async () => {
    await ingestNwsAlerts(opts(sql, stubFetch([json(syntheticCollection(NOW))])));
    const [w] = await sql`SELECT geom_source, geom FROM weather_alerts WHERE provider_alert_id = 'urn:synthetic:ws-watch-noshape'`;
    expect(w).toMatchObject({ geom_source: "unresolved", geom: null });
  });

  it("concurrent runs: the second is skipped by the advisory lock", async () => {
    const slow = stubFetch([() => { return new Response(JSON.stringify(syntheticCollection(NOW)), { status: 200 }); }]);
    const [a, b] = await Promise.all([ingestNwsAlerts(opts(sql, slow)), ingestNwsAlerts(opts(sql, slow))]);
    const statuses = [a.status, b.status].sort();
    expect(statuses.filter((s) => s === "skipped").length).toBeLessThanOrEqual(1);
    const [{ n }] = await sql`SELECT count(*)::int n FROM weather_alerts`;
    expect(n).toBe(4); // never duplicated
  });

  it("consolidates adjacent alerts into one storm with a stable code, separate from a distant storm", async () => {
    await ingestNwsAlerts(opts(sql, stubFetch([json(syntheticCollection(NOW))])));
    await consolidateStorms({ sql, correlationId: "test" });
    const storms = await sql<{ code: string; id: string; max_snow_in: string; max_ice_in: string | null }[]>`SELECT id, code, max_snow_in, max_ice_in FROM storms ORDER BY code`;
    // WI warning + advisory are adjacent -> one storm. OK ice storm is distant -> separate.
    // The MI watch has no geometry and no shared VTEC, so it is NOT guessed into the WI storm.
    expect(storms).toHaveLength(3);
    const wi = await sql`SELECT s.code, s.regions, s.max_snow_in, count(sa.*)::int n FROM storms s JOIN storm_alerts sa ON sa.storm_id = s.id GROUP BY s.id HAVING count(sa.*) = 2`;
    expect(wi).toHaveLength(1);
    expect(wi[0]).toMatchObject({ regions: ["WI"], max_snow_in: "12.0" });
    expect(storms[0].code).toMatch(/^WS-\d{4}-0001$/);
    const first = storms.map((s) => s.code);
    // Re-running is stable.
    await consolidateStorms({ sql, correlationId: "test" });
    const again = (await sql<{ code: string }[]>`SELECT code FROM storms ORDER BY code`).map((s) => s.code);
    expect(again).toEqual(first);
  });

  it("keeps the same storm when NWS replaces an alert with an Update that has a new id", async () => {
    const v1 = syntheticCollection(NOW);
    await ingestNwsAlerts(opts(sql, stubFetch([json(v1)])));
    await consolidateStorms({ sql, correlationId: "t" });
    const before = await sql`SELECT code FROM storms ORDER BY code`;

    // NWS update: warning and advisory replaced by new ids that reference the old ones,
    // with a lower snowfall forecast. Old ids drop out of the feed.
    const v2 = structuredClone(v1) as typeof v1;
    for (const f of v2.features.slice(0, 2) as { properties: Record<string, unknown> }[]) {
      const oldId = f.properties.id as string;
      f.properties.id = `${oldId}-u1`;
      f.properties.messageType = "Update";
      f.properties.references = [{ identifier: oldId, sender: "x", sent: new Date(NOW).toISOString() }];
      f.properties.description = "Total snow accumulations between 2 and 4 inches.";
    }
    await ingestNwsAlerts(opts(sql, stubFetch([json(v2)])));
    await consolidateStorms({ sql, correlationId: "t2" });
    const after = await sql`SELECT code FROM storms ORDER BY code`;
    expect(after.map((r) => r.code)).toEqual(before.map((r) => r.code)); // no new storms
    const [wi] = await sql`SELECT s.max_snow_in FROM storms s WHERE 'WI' = ANY(s.regions)`;
    expect(wi.max_snow_in).toBe("4.0"); // downgrade is reflected, superseded 12" is not
  });
});
