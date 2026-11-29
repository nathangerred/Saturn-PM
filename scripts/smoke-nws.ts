/**
 * LIVE smoke test against api.weather.gov. Not part of CI.
 * Usage: NWS_CONTACT_EMAIL=you@example.com pnpm smoke:nws
 * Validates the real response against our schema and normalizer and prints a summary.
 * It writes nothing to the database.
 */
import { activeWinterAlertsUrl, fetchNws } from "../src/lib/weather/nws/client";
import { NwsAlertCollectionSchema } from "../src/lib/weather/nws/schema";
import { normalizeNwsFeature } from "../src/lib/weather/nws/normalize";

const contact = process.env.NWS_CONTACT_EMAIL;
if (!contact) throw new Error("Set NWS_CONTACT_EMAIL so NWS can identify the client");
const ua = `StormIntelligence/0.1 (${contact})`;

async function main() {
  for (const url of [activeWinterAlertsUrl(), "https://api.weather.gov/alerts/types"]) {
    const r = await fetchNws(url, ua);
    console.log(`\n${url}\n -> ${r.kind}${"status" in r ? ` ${r.status}` : ""}`);
    if (r.kind !== "ok") { console.log(r); process.exitCode = 1; continue; }
    const body = JSON.parse(r.text);
    if (url.endsWith("/types")) {
      const winter = (body.eventTypes as string[]).filter((t) => /snow|winter|ice|blizzard|freez|cold|chill|sleet/i.test(t));
      console.log(" winter-related event types:", winter);
      continue;
    }
    const env = NwsAlertCollectionSchema.safeParse(body);
    console.log(" envelope valid:", env.success, "features:", body.features?.length, "pagination:", body.pagination ?? "none");
    const results = (body.features ?? []).map(normalizeNwsFeature);
    const ok = results.filter((x: { ok: boolean }) => x.ok);
    console.log(` normalized ${ok.length}/${results.length}; rejected reasons:`, results.filter((x: { ok: boolean }) => !x.ok).slice(0, 5));
    const withGeom = ok.filter((x: { ok: true; alert: { geometry: unknown } }) => x.alert.geometry).length;
    const withSnow = ok.filter((x: { ok: true; alert: { snowMaxIn: number | null } }) => x.alert.snowMaxIn != null).length;
    console.log(` with polygon: ${withGeom}, with parsed snow amount: ${withSnow}`);
    console.log(" cache headers:", { etag: r.headers.get("etag"), lastModified: r.headers.get("last-modified"), cacheControl: r.headers.get("cache-control") });
  }
}
main();
