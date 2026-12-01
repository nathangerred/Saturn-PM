/**
 * Download, verify (MD5) and load NWS forecast zone and county boundaries.
 * Usage: pnpm geo:nws-zones            (downloads from weather.gov)
 *        pnpm geo:nws-zones <dir>      (uses <file>.zip already in <dir>)
 * Then re-resolves active alerts and re-runs storm consolidation.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

import { NWS_BOUNDARY_DATASETS, loadBoundaries, md5, readZippedShapefile, reresolveAlertGeometry } from "../src/lib/geo/nws-zones";
import { consolidateStorms } from "../src/lib/storms/consolidate";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const sql = postgres(url, { onnotice: () => {}, max: 2, connection: { TimeZone: "UTC" } });
const localDir = process.argv[2];

async function getZip(ds: (typeof NWS_BOUNDARY_DATASETS)[number]): Promise<Buffer> {
  if (localDir) return readFile(path.join(localDir, `${ds.file}.zip`));
  const ua = `StormIntelligence/0.1${process.env.NWS_CONTACT_EMAIL ? ` (${process.env.NWS_CONTACT_EMAIL})` : ""}`;
  const res = await fetch(ds.url, { headers: { "User-Agent": ua } });
  if (!res.ok) throw new Error(`${ds.url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}


async function main() {
  for (const ds of NWS_BOUNDARY_DATASETS) {
    const zip = await getZip(ds);
    const sum = md5(zip);
    if (sum !== ds.md5) throw new Error(`${ds.file}: MD5 ${sum} does not match published ${ds.md5}. Refusing to load.`);
    const { records, skipped, prj } = await readZippedShapefile(zip, ds.kind);
    const isNad83 = /North_American_1983/i.test(prj);
    const r = await loadBoundaries(sql, ds, records, isNad83);
    console.log(`${ds.file}: ${records.length} rows -> ${r.codes} codes (${skipped} skipped, ${r.removed} retired codes removed, ${isNad83 ? "NAD83 -> WGS84" : "WGS84"})`);
  }
  const n = await reresolveAlertGeometry(sql);
  console.log(`re-resolved geometry for ${n} active alert(s)`);
  await consolidateStorms({ sql, correlationId: "boundary-load" });
}
main().then(() => sql.end()).catch(async (e) => { console.error(e); await sql.end(); process.exit(1); });
