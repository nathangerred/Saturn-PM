import type { Sql } from "postgres";
import { z } from "zod";
import { log } from "../log";
import { emitEvent } from "../events";
import { finishRun, startRun, type RunCounts } from "../ingestion/runs";
import { fetchNws, NWS_BASE } from "../weather/nws/client";
import { parseHwo, type HwoHazard } from "./hwo";

const PROVIDER = "nws_hwo";
const LOCK_KEY = 7_210_300;

const ListSchema = z.object({
  "@graph": z.array(z.object({ id: z.string(), issuingOffice: z.string(), issuanceTime: z.string() })),
});
const ProductSchema = z.object({ id: z.string(), issuingOffice: z.string(), issuanceTime: z.string(), productText: z.string() });

const HAZARD_LABEL: Record<HwoHazard, string> = {
  winter_storm: "Winter storm", heavy_snow: "Heavy snow", blizzard: "Blizzard", ice: "Significant ice", lake_effect_snow: "Lake-effect snow",
};

export interface HwoIngestOptions { sql: Sql; userAgent: string; correlationId: string; trigger?: "schedule" | "manual" | "retry" | "test"; fetchImpl?: typeof fetch; appBaseUrl?: string }

export async function ingestHwo(opts: HwoIngestOptions) {
  const counts: RunCounts = { retrieved: 0, inserted: 0, updated: 0, unchanged: 0, rejected: 0 };
  const reserved = await opts.sql.reserve();
  try {
    const [{ locked }] = await reserved<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(${LOCK_KEY}) AS locked`;
    if (!locked) return { status: "skipped", counts };
    try { return await run(opts, counts); } finally { await reserved`SELECT pg_advisory_unlock(${LOCK_KEY})`; }
  } finally { reserved.release(); }
}

async function run(opts: HwoIngestOptions, counts: RunCounts) {
  const { sql, correlationId } = opts;
  const lg = log.child({ provider: PROVIDER, correlationId });
  const runId = await startRun(sql, PROVIDER, opts.trigger ?? "schedule", correlationId);
  const [prov] = await sql<{ http_cache: { lastIds?: Record<string, string> } }[]>`SELECT http_cache FROM weather_providers WHERE id = ${PROVIDER}`;
  const lastIds = { ...(prov?.http_cache?.lastIds ?? {}) };

  const listRes = await fetchNws(`${NWS_BASE}/products/types/HWO`, opts.userAgent, {}, opts.fetchImpl);
  if (listRes.kind !== "ok") {
    await finishRun(sql, runId, PROVIDER, "provider_unavailable", counts, { error: listRes.kind === "network_error" ? listRes.error : `HTTP ${listRes.status}`, httpCache: { lastIds } });
    return { status: "provider_unavailable", counts };
  }
  const list = ListSchema.safeParse(safeJson(listRes.text));
  if (!list.success) {
    await finishRun(sql, runId, PROVIDER, "unsupported_format", counts, { error: "HWO list failed schema validation", httpCache: { lastIds } });
    return { status: "unsupported_format", counts };
  }

  // Latest product per office; only offices whose latest product changed.
  const latest = new Map<string, { id: string; issuanceTime: string }>();
  for (const p of list.data["@graph"]) {
    const cur = latest.get(p.issuingOffice);
    if (!cur || p.issuanceTime > cur.issuanceTime) latest.set(p.issuingOffice, p);
  }
  const todo = [...latest.entries()].filter(([office, p]) => lastIds[office] !== p.id);
  counts.unchanged = latest.size - todo.length;

  let failures = 0;
  let strongNew = 0;
  const queue = [...todo];
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const [office, meta] = item;
      const res = await fetchNws(`${NWS_BASE}/products/${meta.id}`, opts.userAgent, {}, opts.fetchImpl);
      const prod = res.kind === "ok" ? ProductSchema.safeParse(safeJson(res.text)) : null;
      if (!prod?.success) { failures++; counts.rejected++; continue; }
      counts.retrieved++;
      // Only strong signals are stored; weak mentions (e.g. "accumulating snow") are too noisy.
      const signals = parseHwo(prod.data.productText).filter((s) => s.strength === "strong");
      await sql.begin(async (tx) => {
        await tx`UPDATE early_signals SET is_active = false WHERE provider_id = ${PROVIDER} AND office = ${office} AND source_key <> ${meta.id} AND is_active`;
        for (const s of signals) {
          const regions = [...new Set(s.zoneCodes.map((z) => z.slice(0, 2)))].sort();
          const [row] = await tx<{ inserted: boolean }[]>`
            INSERT INTO early_signals (provider_id, source_key, office, issued_at, valid_days, hazard, excerpt, regions, zone_codes, source_url, geom)
            VALUES (${PROVIDER}, ${meta.id}, ${office}, ${prod.data.issuanceTime}, ${s.period === "day_one" ? "Day 1" : "Days 2-7"},
              ${s.hazard}, ${s.excerpt}, ${regions}, ${s.zoneCodes}, ${`${NWS_BASE}/products/${meta.id}`},
              (SELECT ST_Multi(ST_CollectionExtract(ST_Union(geom), 3)) FROM geographic_boundaries
                 WHERE kind IN ('nws_forecast_zone','nws_county_zone') AND code = ANY(${s.zoneCodes}::text[])))
            ON CONFLICT (provider_id, source_key, hazard) DO UPDATE SET is_active = true
            RETURNING (xmax = 0) AS inserted`;
          counts[row.inserted ? "inserted" : "updated"]++;
          if (s.strength === "strong") {
            const day = prod.data.issuanceTime.slice(0, 10);
            const isNew = await emitEvent(tx as unknown as Sql, {
              fingerprint: `early_signal:${office}:${s.hazard}:${day}`,
              type: "early_signal", priority: "normal",
              title: `Early signal: ${HAZARD_LABEL[s.hazard].toLowerCase()} mentioned by NWS ${office.replace(/^K/, "")} (${regions.join(", ")}), ${s.period === "day_one" ? "today" : "days 2 to 7"}`,
              body: s.excerpt,
              url: `${NWS_BASE}/products/${meta.id}`,
            });
            if (isNew) strongNew++;
          }
        }
      });
      lastIds[office] = meta.id;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  const status = failures && failures === todo.length ? "provider_unavailable" : failures ? "partial" : counts.inserted + counts.updated > 0 ? "success_with_events" : "success_no_events";
  await finishRun(sql, runId, PROVIDER, status, counts, { httpCache: { lastIds }, error: failures ? `${failures} product fetch(es) failed` : undefined });
  lg.info({ status, offices: latest.size, processed: todo.length, strongNew, ...counts }, "HWO ingestion complete");
  return { status, counts, offices: latest.size, processed: todo.length, strongNew };
}

function safeJson(t: string): unknown { try { return JSON.parse(t); } catch { return null; } }
