import type { Sql } from "postgres";
import { log } from "../log";
import { COMMERCIAL_CATEGORIES } from "../weather/event-types";
import { clusterAlerts, seasonYear, stormCode, stormLifecycle, vtecEventKey } from "./cluster";
import { impactTier, TIER_RANK, type ImpactTier } from "./impact";
import { emitEvent } from "../events";
import { matchSightingsToStorms } from "../named-storms/watcher";
import { recommendBudget } from "../budget/recommend";

const LOCK_KEY = 7_210_100;

export interface ConsolidateOptions { sql: Sql; adjacencyKm?: number; correlationId: string; now?: Date }

/**
 * Re-cluster active commercial alerts into storms and refresh storm aggregates.
 * Runs after any alert ingestion that changed records. Idempotent.
 */
export async function consolidateStorms(opts: ConsolidateOptions) {
  const result = await consolidateInTx(opts);
  // Newly created or regrouped storms may now match a name the Weather Channel already announced.
  if (!("skipped" in result)) {
    const named = await matchSightingsToStorms(opts.sql, opts.correlationId, process.env.APP_BASE_URL ?? "", opts.now ?? new Date());
    if (named > 0) await refreshBudgets(opts.sql);
  }
  return result;
}

async function consolidateInTx({ sql, adjacencyKm = 100, correlationId, now = new Date() }: ConsolidateOptions) {
  const categories = [...COMMERCIAL_CATEGORIES];
  return sql.begin(async (tx) => {
    const [{ locked }] = await tx<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS locked`;
    if (!locked) return { skipped: true };

    const alerts = await tx<{ id: string; start: Date; end: Date; vtec: string[]; storm_id: string | null; is_synthetic: boolean }[]>`
      SELECT a.id, COALESCE(a.onset_at, a.effective_at, a.sent_at) AS start,
             COALESCE(a.ends_at, a.expires_at) AS "end", a.vtec, sa.storm_id, a.is_synthetic
      FROM weather_alerts a
      LEFT JOIN storm_alerts sa ON sa.alert_id = a.id AND sa.detached_at IS NULL
      WHERE a.is_active AND a.event_category = ANY(${categories}::text[])
        AND COALESCE(a.onset_at, a.effective_at, a.sent_at) IS NOT NULL`;

    const pairs = await tx<{ a: string; b: string }[]>`
      WITH s AS (
        SELECT id, ST_SimplifyPreserveTopology(geom, 0.01) AS g FROM weather_alerts
        WHERE is_active AND geom IS NOT NULL AND event_category = ANY(${categories}::text[])
      )
      SELECT s1.id AS a, s2.id AS b FROM s s1 JOIN s s2 ON s1.id < s2.id
      WHERE ST_DWithin(s1.g::geography, s2.g::geography, ${adjacencyKm * 1000})`;
    const near = new Set(pairs.map((p) => `${p.a}|${p.b}`));
    const isNear = (x: string, y: string) => near.has(x < y ? `${x}|${y}` : `${y}|${x}`);

    const storms = await tx<{ id: string; created_at: Date; manual_lock: boolean }[]>`
      SELECT id, created_at, manual_lock FROM storms WHERE merged_into IS NULL AND lifecycle_status <> 'archived'`;

    // Continuity: NWS issues updates as NEW alerts with new ids. An unassigned alert inherits
    // the storm of the alert it updates (references / superseded_by), or of any alert sharing
    // its VTEC event number, so a storm keeps its id for its whole life.
    const unassigned = alerts.filter((a) => !a.storm_id).map((a) => a.id);
    const inherited = new Map<string, string>();
    if (unassigned.length) {
      const byRef = await tx<{ id: string; storm_id: string }[]>`
        SELECT DISTINCT ON (a.id) a.id, sa2.storm_id
        FROM weather_alerts a
        JOIN weather_alerts p ON p.provider_id = a.provider_id
          AND (p.provider_alert_id = ANY(a.references_ids) OR p.superseded_by = a.id)
        JOIN storm_alerts sa2 ON sa2.alert_id = p.id AND sa2.detached_at IS NULL
        JOIN storms s2 ON s2.id = sa2.storm_id AND s2.merged_into IS NULL AND s2.lifecycle_status <> 'archived'
        WHERE a.id = ANY(${unassigned}::uuid[])
        ORDER BY a.id, p.sent_at DESC NULLS LAST`;
      byRef.forEach((r) => inherited.set(r.id, r.storm_id));
      const vtecOwners = await tx<{ vtec: string[]; storm_id: string }[]>`
        SELECT a.vtec, sa.storm_id FROM weather_alerts a
        JOIN storm_alerts sa ON sa.alert_id = a.id AND sa.detached_at IS NULL
        JOIN storms s ON s.id = sa.storm_id AND s.merged_into IS NULL AND s.lifecycle_status <> 'archived'
        WHERE a.retrieved_at > now() - interval '21 days'`;
      const keyOwner = new Map<string, string>();
      for (const v of vtecOwners) for (const k of v.vtec.map(vtecEventKey)) if (k && !keyOwner.has(k)) keyOwner.set(k, v.storm_id);
      for (const a of alerts) {
        if (a.storm_id || inherited.has(a.id)) continue;
        const owner = a.vtec.map(vtecEventKey).map((k) => (k ? keyOwner.get(k) : undefined)).find(Boolean);
        if (owner) inherited.set(a.id, owner);
      }
    }

    // Synthetic and live alerts are clustered separately and never share a storm.
    const result = { created: 0, merged: 0, split: 0, reassigned: 0 };
    for (const synthetic of [false, true]) {
      const group = alerts.filter((a) => a.is_synthetic === synthetic);
      if (!group.length) continue;
      const res = clusterAlerts(
        group.map((a) => ({ id: a.id, start: a.start.getTime(), end: a.end.getTime(), stormId: a.storm_id ?? inherited.get(a.id) ?? null,
          vtecKeys: a.vtec.map(vtecEventKey).filter((k): k is string => !!k) })),
        storms.map((s) => ({ id: s.id, createdAt: s.created_at.getTime(), locked: s.manual_lock })),
        isNear,
      );
      const keyToId = new Map<string, string>();
      for (const key of res.newStormKeys) {
        const season = seasonYear(now);
        const [{ nextval }] = await tx<{ nextval: string }[]>`SELECT nextval('storm_code_seq')`;
        const [row] = await tx<{ id: string }[]>`
          INSERT INTO storms (code, season, is_synthetic) VALUES (${(synthetic ? "SYN-" : "") + stormCode(season, Number(nextval))}, ${season}, ${synthetic}) RETURNING id`;
        keyToId.set(key, row.id);
        await tx`INSERT INTO audit_logs (actor_kind, action, entity_type, entity_id, correlation_id) VALUES ('worker','storm.created','storm',${row.id},${correlationId})`;
        result.created++;
      }
      for (const m of res.merges) {
        await tx`UPDATE storms SET merged_into = ${m.into}, lifecycle_status = 'archived', updated_at = now() WHERE id = ${m.from}`;
        await tx`INSERT INTO audit_logs (actor_kind, action, entity_type, entity_id, after, correlation_id) VALUES ('worker','storm.merged','storm',${m.from},${tx.json({ into: m.into })},${correlationId})`;
        result.merged++;
      }
      result.split += res.splits.length;
      for (const a of group) {
        const target = res.assignment.get(a.id)!;
        const stormId = keyToId.get(target) ?? target;
        if (stormId === a.storm_id) continue;
        if (a.storm_id) await tx`UPDATE storm_alerts SET detached_at = now() WHERE alert_id = ${a.id} AND detached_at IS NULL`;
        await tx`
          INSERT INTO storm_alerts (storm_id, alert_id, method, reason) VALUES (${stormId}, ${a.id}, 'auto', ${tx.json({ correlationId })})
          ON CONFLICT (storm_id, alert_id) DO UPDATE SET detached_at = NULL, associated_at = now(), method = 'auto'`;
        result.reassigned++;
      }
    }

    // Refresh aggregates for every non-archived, unmerged storm.
    await tx`
      UPDATE storms s SET
        footprint = agg.footprint, starts_at = agg.starts_at, ends_at = agg.ends_at,
        max_snow_in = agg.max_snow, max_ice_in = agg.max_ice, countries = agg.countries,
        updated_at = now()
      FROM (
        SELECT sa.storm_id,
          ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Union(a.geom)), 3)) AS footprint,
          MIN(COALESCE(a.onset_at, a.effective_at, a.sent_at)) AS starts_at,
          MAX(COALESCE(a.ends_at, a.expires_at)) AS ends_at,
          MAX(a.snow_max_in) AS max_snow, MAX(a.ice_max_in) AS max_ice,
          ARRAY_AGG(DISTINCT a.country_code) AS countries
        FROM storm_alerts sa JOIN weather_alerts a ON a.id = sa.alert_id
        WHERE sa.detached_at IS NULL
          -- Current forecast only: use active alerts while any exist, so a downgrade lowers the
          -- storm's amounts. Once every alert has ended, keep the last known picture.
          AND (a.is_active OR NOT EXISTS (
            SELECT 1 FROM storm_alerts x JOIN weather_alerts y ON y.id = x.alert_id
            WHERE x.storm_id = sa.storm_id AND x.detached_at IS NULL AND y.is_active))
        GROUP BY sa.storm_id
      ) agg
      WHERE s.id = agg.storm_id AND s.merged_into IS NULL`;
    // Regions: US state / CA province prefixes of the UGC/zone codes (e.g. WIZ066 -> WI).
    await tx`
      UPDATE storms s SET regions = r.regions
      FROM (
        SELECT sa.storm_id, ARRAY_AGG(DISTINCT LEFT(z, 2) ORDER BY LEFT(z, 2)) AS regions
        FROM storm_alerts sa JOIN weather_alerts a ON a.id = sa.alert_id, UNNEST(a.zone_codes) z
        WHERE sa.detached_at IS NULL GROUP BY sa.storm_id
      ) r WHERE s.id = r.storm_id`;

    const live = await tx<{ id: string; starts_at: Date | null; ends_at: Date | null; only_watches: boolean; manual_lock: boolean }[]>`
      SELECT s.id, s.starts_at, s.ends_at, s.manual_lock,
        BOOL_AND(a.event_type ILIKE '%Watch%') AS only_watches
      FROM storms s JOIN storm_alerts sa ON sa.storm_id = s.id AND sa.detached_at IS NULL
      JOIN weather_alerts a ON a.id = sa.alert_id
      WHERE s.merged_into IS NULL AND s.lifecycle_status <> 'archived'
      GROUP BY s.id`;
    for (const s of live) {
      if (!s.starts_at || !s.ends_at) continue;
      const lc = stormLifecycle(s.starts_at.getTime(), s.ends_at.getTime(), now.getTime(), s.only_watches);
      await tx`UPDATE storms SET lifecycle_status = ${lc} WHERE id = ${s.id} AND lifecycle_status <> ${lc}`;
    }

    // Impact tiers, with an event when a storm first reaches significant or major.
    const tiers = await tx<{ id: string; code: string; verified_name: string | null; impact_tier: ImpactTier | null; max_snow_in: string | null;
      max_ice_in: string | null; events: string[]; regions: string[]; is_synthetic: boolean; starts_at: Date | null }[]>`
      SELECT s.id, s.code, s.verified_name, s.impact_tier, s.max_snow_in, s.max_ice_in, s.regions, s.is_synthetic, s.starts_at,
        ARRAY_AGG(DISTINCT a.event_type) AS events
      FROM storms s JOIN storm_alerts sa ON sa.storm_id = s.id AND sa.detached_at IS NULL
      JOIN weather_alerts a ON a.id = sa.alert_id AND a.is_active
      WHERE s.merged_into IS NULL AND s.lifecycle_status <> 'archived'
      GROUP BY s.id`;
    for (const s of tiers) {
      const t = impactTier({ maxSnowIn: s.max_snow_in == null ? null : Number(s.max_snow_in), maxIceIn: s.max_ice_in == null ? null : Number(s.max_ice_in), events: s.events });
      if (t.tier === s.impact_tier) continue;
      await tx`UPDATE storms SET impact_tier = ${t.tier}, impact_reasons = ${t.reasons}, updated_at = now() WHERE id = ${s.id}`;
      const prev = s.impact_tier ? TIER_RANK[s.impact_tier] : 0;
      if (TIER_RANK[t.tier] > prev && t.tier !== "minor") {
        const label = s.verified_name ? `Winter Storm ${s.verified_name}` : s.code;
        await emitEvent(tx as unknown as Sql, {
          fingerprint: `storm_tier:${s.id}:${t.tier}`,
          type: t.tier === "major" ? "major_storm" : "storm_upgraded",
          priority: t.tier === "major" ? "high" : "normal",
          title: `${t.tier === "major" ? "Major" : "Significant"} storm: ${label} (${s.regions.join(", ")})`,
          body: t.reasons.join("; "),
          url: `${process.env.APP_BASE_URL ?? ""}/storms/${s.id}`,
          stormId: s.id, isSynthetic: s.is_synthetic,
        });
      }
    }
    // Addressable market: residents whose 2020 Census tract center of population lies inside
    // the footprint. Counts people where they live (a mountain zone does not get the valley
    // city's residents). Recomputed only when the footprint changes.
    await tx`
      UPDATE storms s SET footprint_hash = md5(ST_AsBinary(s.footprint)),
        footprint_km2 = ROUND((ST_Area(s.footprint::geography) / 1e6)::numeric, 1),
        est_population = (SELECT SUM(p.population)::int FROM population_points p WHERE ST_Intersects(s.footprint, p.geom))
      WHERE s.merged_into IS NULL AND s.lifecycle_status <> 'archived' AND s.footprint IS NOT NULL
        AND s.footprint_hash IS DISTINCT FROM md5(ST_AsBinary(s.footprint))`;

    await refreshBudgets(tx as unknown as Sql);

    log.info({ correlationId, ...result }, "Storm consolidation complete");
    return result;
  });
}

/** Recompute every live storm's budget recommendation (cheap; pure function per storm). */
export async function refreshBudgets(sql: Sql) {
  const forBudget = await sql<{ id: string; impact_tier: ImpactTier | null; impact_reasons: string[]; verified_name: string | null;
      est_population: number | null; footprint_km2: string | null; regions: string[]; has_pop_data: boolean }[]>`
      SELECT s.id, s.impact_tier, s.impact_reasons, s.verified_name, s.est_population, s.footprint_km2, s.regions,
        EXISTS (SELECT 1 FROM population_points) AS has_pop_data
      FROM storms s WHERE s.merged_into IS NULL AND s.lifecycle_status <> 'archived'`;
    for (const s of forBudget) {
      const rec = recommendBudget({
        tier: s.impact_tier, tierReasons: s.impact_reasons, namedStorm: s.verified_name, regions: s.regions,
        // No population loaded at all means unknown, not zero; loaded but nothing inside means 0 residents.
        estPopulation: s.has_pop_data ? (s.est_population ?? 0) : null,
        areaKm2: s.footprint_km2 == null ? null : Number(s.footprint_km2),
      });
      await sql`UPDATE storms SET recommended_budget_cents = ${rec.cents}, budget_rationale = ${sql.json(rec.rationale)}
        WHERE id = ${s.id} AND (recommended_budget_cents IS DISTINCT FROM ${rec.cents} OR budget_rationale <> ${sql.json(rec.rationale)})`;
    }

}
