import { afterAll, beforeEach, expect, it } from "vitest";
import type { Sql } from "postgres";
import { loadBoundaries, reresolveAlertGeometry, type BoundaryRecord } from "@/lib/geo/nws-zones";
import { ingestNwsAlerts } from "@/lib/ingestion/nws-alerts";
import { syntheticCollection } from "../fixtures/nws/synthetic";
import { describeDb, freshDb, json, stubFetch } from "./db";

const ds = { kind: "nws_forecast_zone" as const, file: "z_test", url: "https://example.invalid/z_test.zip", md5: "x", validFrom: "2026-04-16" };
const box = (w: number, s: number, e: number, n: number) => ({ type: "Polygon" as const, coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });

describeDb("NWS boundary loading (PostGIS)", () => {
  let sql: Sql;
  beforeEach(async () => { if (sql) await sql.end(); sql = await freshDb(); });
  afterAll(async () => { await sql?.end(); });

  it("unions duplicate codes, reprojects NAD83, and retires codes absent from a new version", async () => {
    const v1: BoundaryRecord[] = [
      { code: "MIZ056", name: "A", region: "MI", geometry: box(-86, 42, -85.5, 42.5) },
      { code: "MIZ056", name: "A", region: "MI", geometry: box(-85.5, 42, -85.2, 42.5) },
      { code: "MIZ099", name: "Old", region: "MI", geometry: box(-84, 42, -83.5, 42.5) },
    ];
    expect(await loadBoundaries(sql, ds, v1, true)).toEqual({ codes: 2, removed: 0 });
    const [z] = await sql`SELECT ST_SRID(geom) srid, ST_XMax(geom) xmax FROM geographic_boundaries WHERE code = 'MIZ056'`;
    expect(z.srid).toBe(4326);
    expect(Number(z.xmax)).toBeCloseTo(-85.2, 3);
    const v2 = v1.slice(0, 2);
    expect(await loadBoundaries(sql, ds, v2, true)).toEqual({ codes: 1, removed: 1 });
  });

  it("re-resolves geometry for zone-based alerts after boundaries load", async () => {
    await ingestNwsAlerts({ sql, userAgent: "t", correlationId: "t", fetchImpl: stubFetch([json(syntheticCollection(Date.now()))]) });
    const before = await sql`SELECT geom_source FROM weather_alerts WHERE provider_alert_id = 'urn:synthetic:ws-watch-noshape'`;
    expect(before[0].geom_source).toBe("unresolved");
    await loadBoundaries(sql, ds, [
      { code: "MIZ056", name: "A", region: "MI", geometry: box(-86, 42, -85.5, 42.5) },
      { code: "MIZ057", name: "B", region: "MI", geometry: box(-85.5, 42, -85, 42.5) },
    ], false);
    expect(await reresolveAlertGeometry(sql)).toBe(1);
    const [after] = await sql`SELECT geom_source, ST_Area(geom::geography) > 0 AS area FROM weather_alerts WHERE provider_alert_id = 'urn:synthetic:ws-watch-noshape'`;
    expect(after).toMatchObject({ geom_source: "resolved_zones", area: true });
  });
});
