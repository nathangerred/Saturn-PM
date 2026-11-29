/**
 * Local development seed.
 *
 * Creates the real organization/client/brand records (names only; no colors,
 * territories or dealer data are invented) plus, ONLY when
 * ALLOW_SYNTHETIC_DATA=true, clearly labelled synthetic alerts, dealers and a
 * synthetic territory so the dashboard has something to render offline.
 * Refuses to load synthetic data when NODE_ENV=production.
 */
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { normalizeNwsFeature } from "../src/lib/weather/nws/normalize";
import { upsertAlert } from "../src/lib/ingestion/nws-alerts";
import { consolidateStorms } from "../src/lib/storms/consolidate";
import { syntheticCollection } from "../tests/fixtures/nws/synthetic";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const synthetic = process.env.ALLOW_SYNTHETIC_DATA === "true";
if (synthetic && process.env.NODE_ENV === "production") throw new Error("Refusing to seed synthetic data in production");
const sql = postgres(url, { onnotice: () => {}, connection: { TimeZone: "UTC" } });

async function main() {
  const [org] = await sql`
    INSERT INTO organizations (name) SELECT 'Saturn Lounge' WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE name = 'Saturn Lounge')
    RETURNING id`;
  const orgId = org?.id ?? (await sql`SELECT id FROM organizations WHERE name = 'Saturn Lounge'`)[0].id;
  const [client] = await sql`
    INSERT INTO clients (organization_id, name, slug) VALUES (${orgId}, 'Douglas Dynamics', 'douglas-dynamics')
    ON CONFLICT (organization_id, slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`;
  for (const [name, slug] of [["WESTERN", "western"], ["FISHER", "fisher"], ["SnowEx", "snowex"]]) {
    await sql`INSERT INTO brands (client_id, name, slug) VALUES (${client.id}, ${name}, ${slug}) ON CONFLICT (client_id, slug) DO NOTHING`;
  }
  const devUser = "00000000-0000-4000-8000-000000000001";
  await sql`INSERT INTO app_users (id, email, full_name) VALUES (${devUser}, 'dev-admin@example.invalid', 'Local Dev Admin') ON CONFLICT DO NOTHING`;
  await sql`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES (${orgId}, ${devUser}, 'admin') ON CONFLICT DO NOTHING`;
  console.log("seeded organization, client, brands, dev admin");

  if (!synthetic) {
    console.log("ALLOW_SYNTHETIC_DATA is not 'true': skipping synthetic weather, dealers and territories");
    return;
  }

  const brands = await sql<{ id: string; slug: string }[]>`SELECT id, slug FROM brands WHERE client_id = ${client.id}`;
  const dealers: [string, number, number, string[]][] = [
    ["SYNTHETIC Dealer 01", -88.0, 43.05, ["western", "snowex"]],
    ["SYNTHETIC Dealer 02", -89.4, 43.07, ["fisher"]],
    ["SYNTHETIC Dealer 03", -97.5, 35.47, ["snowex"]],
    ["SYNTHETIC Dealer 04", -85.6, 42.3, ["western", "fisher"]],
  ];
  for (const [i, [name, lon, lat, carried]] of dealers.entries()) {
    const [d] = await sql`
      INSERT INTO dealers (client_id, external_id, name, city, region_code, country_code, location, geocode_source, market_priority, service_radius_km, is_synthetic)
      VALUES (${client.id}, ${`SYN-${i + 1}`}, ${name}, 'Synthetic City', NULL, 'US', ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326), 'synthetic', ${(i % 3) + 1}, 80, true)
      ON CONFLICT (client_id, external_id) DO UPDATE SET name = EXCLUDED.name RETURNING id`;
    for (const slug of carried) {
      const b = brands.find((x) => x.slug === slug)!;
      await sql`INSERT INTO dealer_brands (dealer_id, brand_id, verified) VALUES (${d.id}, ${b.id}, false) ON CONFLICT DO NOTHING`;
    }
  }
  console.log(`seeded ${dealers.length} synthetic dealers`);

  const runId = randomUUID();
  await sql`INSERT INTO weather_ingestion_runs (id, provider_id, trigger, correlation_id, status, finished_at) VALUES (${runId}, 'synthetic', 'manual', 'seed', 'success_with_events', now())`;
  let n = 0;
  for (const f of syntheticCollection(Date.now()).features) {
    const r = normalizeNwsFeature(f);
    if (!r.ok || r.alert.status !== "Actual") continue;
    await upsertAlert(sql, { ...r.alert, providerId: "synthetic" }, runId);
    n++;
  }
  await sql`UPDATE weather_providers SET last_success_at = now(), last_attempt_at = now() WHERE id = 'synthetic'`;
  await consolidateStorms({ sql, correlationId: "seed" });
  console.log(`seeded ${n} synthetic alerts and consolidated storms`);
}
main().then(() => sql.end()).catch(async (e) => { console.error(e); await sql.end(); process.exit(1); });
