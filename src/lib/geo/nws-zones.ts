import { createHash } from "node:crypto";
import AdmZip from "adm-zip";
import * as shapefile from "shapefile";
import type { Sql } from "postgres";
import type { Geometry } from "geojson";

/**
 * NWS zone and county boundaries (https://www.weather.gov/gis/).
 *
 * Alerts identify areas by UGC code. Forecast zones are SSZnnn (STATE_ZONE),
 * county zones are SSCnnn (state + last three FIPS digits). Live sampling on
 * Dec 1, 2026 found every winter alert zone-based with no polygon, so these
 * boundaries are what puts real alerts on the map.
 *
 * Versions change roughly yearly. Update the manifest with the file name and
 * MD5 published on the NWS page; the loader refuses a file whose MD5 differs.
 */
export interface NwsBoundaryDataset {
  kind: "nws_forecast_zone" | "nws_county_zone";
  file: string;
  url: string;
  md5: string;
  validFrom: string;
}

export const NWS_BOUNDARY_DATASETS: NwsBoundaryDataset[] = [
  { kind: "nws_forecast_zone", file: "z_16ap26", url: "https://www.weather.gov/source/gis/Shapefiles/WSOM/z_16ap26.zip", md5: "004dc6501dc3d50e7b36652cb9d02bd3", validFrom: "2026-04-16" },
  { kind: "nws_county_zone", file: "c_16ap26", url: "https://www.weather.gov/source/gis/Shapefiles/County/c_16ap26.zip", md5: "734d75df3791bdc0cbb29fd6ed75a387", validFrom: "2026-04-16" },
];

export interface BoundaryRecord { code: string; name: string; region: string; geometry: Geometry }

/** Map one shapefile attribute row to a UGC code. Returns null for rows that can't be coded. */
export function ugcFromAttributes(kind: NwsBoundaryDataset["kind"], p: Record<string, unknown>): { code: string; name: string; region: string } | null {
  const state = String(p.STATE ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(state)) return null;
  if (kind === "nws_forecast_zone") {
    const zone = String(p.ZONE ?? "").trim();
    if (!/^\d{3}$/.test(zone)) return null;
    return { code: `${state}Z${zone}`, name: String(p.NAME ?? "").trim(), region: state };
  }
  const fips = String(p.FIPS ?? "").trim();
  if (!/^\d{5}$/.test(fips)) return null;
  return { code: `${state}C${fips.slice(2)}`, name: String(p.COUNTYNAME ?? "").trim(), region: state };
}

export function md5(buf: Buffer): string {
  return createHash("md5").update(buf).digest("hex");
}

/** Read all records from a zipped shapefile held in memory. */
export async function readZippedShapefile(zip: Buffer, kind: NwsBoundaryDataset["kind"]): Promise<{ records: BoundaryRecord[]; skipped: number; prj: string }> {
  const z = new AdmZip(zip);
  const entry = (ext: string) => z.getEntries().find((e) => e.entryName.toLowerCase().endsWith(ext));
  const shp = entry(".shp"), dbf = entry(".dbf"), prj = entry(".prj");
  if (!shp || !dbf) throw new Error("Archive is missing .shp or .dbf");
  const prjText = prj?.getData().toString("utf8") ?? "";
  // Supported: geographic NAD83 or WGS84. Anything projected would need a transform we don't assume.
  if (prjText && !/GEOGCS\[/.test(prjText)) throw new Error(`Unsupported projection: ${prjText.slice(0, 120)}`);
  const source = await shapefile.open(shp.getData(), dbf.getData(), { encoding: "latin1" });
  const records: BoundaryRecord[] = [];
  let skipped = 0;
  for (;;) {
    const r = await source.read();
    if (r.done) break;
    const f = r.value;
    const ugc = ugcFromAttributes(kind, (f.properties ?? {}) as Record<string, unknown>);
    if (!ugc || !f.geometry) { skipped++; continue; }
    records.push({ ...ugc, geometry: f.geometry });
  }
  return { records, skipped, prj: prjText };
}

/**
 * Replace one boundary kind atomically. Rows with the same code (counties split
 * between offices, multi-part zones) are unioned. Codes absent from the new
 * version are removed. Geometry is made valid and reprojected NAD83 -> WGS84.
 */
export async function loadBoundaries(sql: Sql, ds: NwsBoundaryDataset, records: BoundaryRecord[], isNad83: boolean) {
  const srid = isNad83 ? 4269 : 4326;
  return sql.begin(async (tx) => {
    await tx`CREATE TEMP TABLE stage_bounds (code text, name text, region text, gj text) ON COMMIT DROP`;
    for (let i = 0; i < records.length; i += 200) {
      const chunk = records.slice(i, i + 200).map((r) => ({ code: r.code, name: r.name, region: r.region, gj: JSON.stringify(r.geometry) }));
      await tx`INSERT INTO stage_bounds ${tx(chunk)}`;
    }
    const source = `NWS ${ds.file} (valid ${ds.validFrom})`;
    const upserted = await tx<{ code: string }[]>`
      INSERT INTO geographic_boundaries (kind, code, name, region_code, country_code, geom, source, source_url, loaded_at)
      SELECT ${ds.kind}, code, MIN(name), MIN(region), 'US',
        ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Transform(ST_Union(ST_SetSRID(ST_GeomFromGeoJSON(gj), ${srid})), 4326)), 3)),
        ${source}, ${ds.url}, now()
      FROM stage_bounds GROUP BY code
      ON CONFLICT (kind, code) DO UPDATE SET name = EXCLUDED.name, region_code = EXCLUDED.region_code,
        geom = EXCLUDED.geom, source = EXCLUDED.source, source_url = EXCLUDED.source_url, loaded_at = now()
      RETURNING code`;
    const removed = await tx`
      DELETE FROM geographic_boundaries WHERE kind = ${ds.kind} AND NOT (code = ANY(${upserted.map((u) => u.code)}::text[]))
      RETURNING code`;
    await tx`INSERT INTO audit_logs (actor_kind, action, entity_type, entity_id, after)
      VALUES ('system', 'boundaries.loaded', 'geographic_boundaries', ${ds.kind}, ${tx.json({ file: ds.file, codes: upserted.length, removed: removed.length })})`;
    return { codes: upserted.length, removed: removed.length };
  });
}

/** Resolve every active alert without a provider polygon against the loaded boundaries. */
export async function reresolveAlertGeometry(sql: Sql) {
  const rows = await sql`
    UPDATE weather_alerts a SET geom = z.geom, geom_source = 'resolved_zones'
    FROM (
      SELECT a2.id, ST_Multi(ST_CollectionExtract(ST_Union(b.geom), 3)) AS geom
      FROM weather_alerts a2
      JOIN geographic_boundaries b ON b.kind IN ('nws_forecast_zone','nws_county_zone') AND b.code = ANY(a2.zone_codes)
      WHERE a2.is_active AND a2.geom_source <> 'provider_polygon'
      GROUP BY a2.id
    ) z
    WHERE a.id = z.id RETURNING a.id`;
  return rows.length;
}
