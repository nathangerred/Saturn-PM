import type { Sql } from "postgres";
import { log } from "../log";
import { COMMERCIAL_CATEGORIES } from "../weather/event-types";
import { clusterAlerts, seasonYear, stormCode, stormLifecycle, vtecEventKey } from "./cluster";

const LOCK_KEY = 7_210_100;

export interface ConsolidateOptions { sql: Sql; adjacencyKm?: number; correlationId: string; now?: Date }

/**
 * Re-cluster active commercial alerts into storms and refresh storm aggregates.
 * Runs after any alert ingestion that changed records. Idempotent.
 */
export async function consolidateStorms({ sql, adjacencyKm = 100, correlationId, now = new Date() }: ConsolidateOptions) {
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

    // Synthetic and live alerts are clustered separately and never share a storm.
    const result = { created: 0, merged: 0, split: 0, reassigned: 0 };
    for (const synthetic of [false, true]) {
      const group = alerts.filter((a) => a.is_synthetic === synthetic);
      if (!group.length) continue;
      const res = clusterAlerts(
        group.map((a) => ({ id: a.id, start: a.start.getTime(), end: a.end.getTime(), stormId: a.storm_id,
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
    log.info({ correlationId, ...result }, "Storm consolidation complete");
    return result;
  });
}
