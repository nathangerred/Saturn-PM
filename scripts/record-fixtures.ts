/**
 * Records LIVE provider responses into tests/fixtures/recorded/ for repeatable tests.
 * Usage: NWS_CONTACT_EMAIL=you@example.com pnpm fixtures:record
 * Recorded files are real data at a point in time and are named with the retrieval timestamp.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { activeWinterAlertsUrl, fetchNws, NWS_BASE } from "../src/lib/weather/nws/client";

const contact = process.env.NWS_CONTACT_EMAIL;
if (!contact) throw new Error("Set NWS_CONTACT_EMAIL");
const ua = `StormIntelligence/0.1 (${contact})`;
const dir = path.join(process.cwd(), "tests", "fixtures", "recorded");

async function main() {
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const targets: Record<string, string> = {
    "nws-alerts-active-winter": activeWinterAlertsUrl(),
    "nws-alert-types": `${NWS_BASE}/alerts/types`,
  };
  for (const [name, url] of Object.entries(targets)) {
    const r = await fetchNws(url, ua);
    if (r.kind !== "ok") { console.error(name, r); process.exitCode = 1; continue; }
    const file = path.join(dir, `${name}.${stamp}.json`);
    await writeFile(file, JSON.stringify({ _meta: { url, retrievedAt: new Date().toISOString(), status: r.status }, body: JSON.parse(r.text) }, null, 2));
    console.log("wrote", file);
  }
}
main();
