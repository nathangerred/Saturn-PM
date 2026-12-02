/**
 * Load population reference data.
 *
 *  1. Census tract centers of population (2020 Census) -> population_points.
 *     Used to estimate residents inside a storm footprint.
 *  2. Census county estimates (Vintage 2025, with Vintage 2021 fallback for legacy
 *     Connecticut counties) -> geographic_boundaries.population on NWS county zones.
 *     Used for county-level market context.
 *
 * Usage: pnpm geo:population [tracts.txt current.csv fallback.csv]   (downloads if omitted)
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import postgres from "postgres";
import { parseCountyPopulation, parseTractCenters, POPULATION_DATASET, POPULATION_FALLBACK, TRACT_CENTERS } from "../src/lib/geo/population";

const sql = postgres(process.env.DATABASE_URL!, { onnotice: () => {}, max: 2 });

async function getText(path: string | undefined, url: string, enc: BufferEncoding) {
  if (path) return readFile(path, enc);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer()).toString(enc);
}
const short = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 12);

async function loadTracts(text: string) {
  const rows = parseTractCenters(text);
  const source = `US Census 2020 tract centers of population (sha256 ${short(text)})`;
  await sql.begin(async (tx) => {
    await tx`TRUNCATE population_points`;
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000);
      await tx`
        INSERT INTO population_points (geoid, population, geom, source)
        SELECT geoid, population, ST_SetSRID(ST_MakePoint(lon, lat), 4326), ${source}
        FROM jsonb_to_recordset(${tx.json(chunk)}) AS t(geoid text, population int, lat float8, lon float8)`;
    }
    await tx`INSERT INTO audit_logs (actor_kind, action, entity_type, entity_id, after)
      VALUES ('system','population.loaded','population_points','tracts', ${tx.json({ source, tracts: rows.length })})`;
  });
  return { tracts: rows.length, people: rows.reduce((s, r) => s + r.population, 0) };
}

async function loadCounties(text: string, ds: typeof POPULATION_DATASET, onlyMissing: boolean) {
  const rows = [...parseCountyPopulation(text, ds.column).entries()].map(([code, population]) => ({ code, population }));
  const source = `US Census county estimates V${ds.vintage} (sha256 ${short(text)})`;
  return sql.begin(async (tx) => {
    const u = await tx`
      UPDATE geographic_boundaries g SET population = s.population, population_source = ${source}
      FROM jsonb_to_recordset(${tx.json(rows)}) AS s(code text, population int)
      WHERE g.kind = 'nws_county_zone' AND g.code = s.code
        AND (${!onlyMissing} OR g.population IS NULL OR g.population_source LIKE ${`%V${ds.vintage}%`})
      RETURNING g.code`;
    await tx`INSERT INTO audit_logs (actor_kind, action, entity_type, entity_id, after)
      VALUES ('system','population.loaded','geographic_boundaries','nws_county_zone', ${tx.json({ source, matched: u.length, rows: rows.length })})`;
    return { rows: rows.length, updated: u.length };
  });
}

async function main() {
  const [tractPath, curPath, fbPath] = process.argv.slice(2);
  const t = await loadTracts(await getText(tractPath, TRACT_CENTERS.url, "utf8"));
  console.log(`tracts: ${t.tracts.toLocaleString()} centers, ${t.people.toLocaleString()} people`);
  const cur = await loadCounties(await getText(curPath, POPULATION_DATASET.url, "latin1"), POPULATION_DATASET, false);
  console.log(`counties V${POPULATION_DATASET.vintage}: ${cur.updated} NWS county zones updated`);
  const fb = await loadCounties(await getText(fbPath, POPULATION_FALLBACK.url, "latin1"), POPULATION_FALLBACK, true);
  console.log(`counties V${POPULATION_FALLBACK.vintage} fallback: ${fb.updated} legacy zones filled`);
  // Force storm population to be recomputed with the new data.
  await sql`UPDATE storms SET footprint_hash = NULL`;
}
main().then(() => sql.end()).catch(async (e) => { console.error(e); await sql.end(); process.exit(1); });
