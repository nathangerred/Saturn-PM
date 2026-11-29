import { createHash } from "node:crypto";
import type { Sql } from "postgres";
import { log } from "../log";
import { activeWinterAlertsUrl, fetchNws } from "../weather/nws/client";
import { NwsAlertCollectionSchema } from "../weather/nws/schema";
import { normalizeNwsFeature, type NormalizedAlert } from "../weather/nws/normalize";
import { finishRun, startRun, type RunCounts } from "./runs";

const PROVIDER = "nws_alerts";
const LOCK_KEY = 7_210_001; // advisory lock id for this job

export interface IngestOptions {
  sql: Sql;
  userAgent: string;
  trigger?: "schedule" | "manual" | "retry" | "test";
  correlationId: string;
  jobId?: string;
  fetchImpl?: typeof fetch;
  url?: string;
}

export interface IngestResult {
  runId: string | null;
  status: string;
  counts: RunCounts;
  skipped?: "locked";
}

/**
 * NWS active winter alerts ingestion.
 *
 * Invariants:
 *  - A failed or malformed fetch never modifies or deactivates stored alerts.
 *  - Absence from the feed deactivates an alert only after a complete, valid fetch.
 *  - Re-running with the same payload is a no-op apart from last_seen_at.
 *  - Only one instance runs at a time (Postgres advisory lock).
 */
export async function ingestNwsAlerts(opts: IngestOptions): Promise<IngestResult> {
  const { sql } = opts;
  const counts: RunCounts = { retrieved: 0, inserted: 0, updated: 0, unchanged: 0, rejected: 0 };
  const reserved = await sql.reserve();
  try {
    const [{ locked }] = await reserved<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(${LOCK_KEY}) AS locked`;
    if (!locked) return { runId: null, status: "skipped", counts, skipped: "locked" };
    try {
      return await run(opts, counts);
    } finally {
      await reserved`SELECT pg_advisory_unlock(${LOCK_KEY})`;
    }
  } finally {
    reserved.release();
  }
}

async function run(opts: IngestOptions, counts: RunCounts): Promise<IngestResult> {
  const { sql, correlationId } = opts;
  const lg = log.child({ provider: PROVIDER, correlationId });
  const runId = await startRun(sql, PROVIDER, opts.trigger ?? "schedule", correlationId, opts.jobId);
  const [prov] = await sql<{ http_cache: { etag?: string; lastModified?: string } }[]>`
    SELECT http_cache FROM weather_providers WHERE id = ${PROVIDER}`;
  const url = opts.url ?? activeWinterAlertsUrl();

  const res = await fetchNws(url, opts.userAgent, { etag: prov?.http_cache?.etag, lastModified: prov?.http_cache?.lastModified }, opts.fetchImpl);

  if (res.kind === "network_error") {
    lg.warn({ error: res.error }, "NWS fetch failed");
    await finishRun(sql, runId, PROVIDER, "provider_unavailable", counts, { error: res.error });
    return { runId, status: "provider_unavailable", counts };
  }
  if (res.kind === "http_error") {
    lg.warn({ status: res.status }, "NWS HTTP error");
    await finishRun(sql, runId, PROVIDER, res.status >= 500 || res.status === 429 ? "provider_unavailable" : "failed", counts, {
      httpStatus: res.status, error: `HTTP ${res.status}`, errorDetail: { body: res.text.slice(0, 2000) },
    });
    return { runId, status: "failed", counts };
  }
  if (res.kind === "not_modified") {
    await finishRun(sql, runId, PROVIDER, "not_modified", counts, { httpStatus: 304, httpCache: prov?.http_cache ?? {} });
    return { runId, status: "not_modified", counts };
  }

  let body: unknown;
  try {
    body = JSON.parse(res.text);
  } catch {
    await finishRun(sql, runId, PROVIDER, "unsupported_format", counts, { httpStatus: res.status, error: "Response was not valid JSON", errorDetail: { head: res.text.slice(0, 500) } });
    return { runId, status: "unsupported_format", counts };
  }
  const envelope = NwsAlertCollectionSchema.safeParse(body);
  const rawId = await storeRaw(sql, url, res.status, res.headers.get("content-type"), res.text, body);
  if (!envelope.success) {
    await finishRun(sql, runId, PROVIDER, "unsupported_format", counts, { httpStatus: res.status, error: "Envelope failed schema validation", errorDetail: envelope.error.issues.slice(0, 5), rawPayloadId: rawId });
    return { runId, status: "unsupported_format", counts };
  }
  if (envelope.data.pagination?.next) {
    // Not expected for /alerts/active. Treat as partial so absence-based expiry is skipped.
    lg.warn({ next: envelope.data.pagination.next }, "Unexpected pagination on active alerts");
  }
  const complete = !envelope.data.pagination?.next;

  const alerts: NormalizedAlert[] = [];
  const rejects: { id?: string; reason: string }[] = [];
  for (const f of envelope.data.features) {
    counts.retrieved++;
    const n = normalizeNwsFeature(f);
    if (n.ok) {
      if (n.alert.status !== "Actual") { counts.rejected++; rejects.push({ id: n.alert.providerAlertId, reason: `status=${n.alert.status}` }); continue; }
      alerts.push(n.alert);
    } else { counts.rejected++; rejects.push({ id: n.providerAlertId, reason: n.reason }); }
  }

  await sql.begin(async (tx) => {
    const seen: string[] = [];
    for (const a of alerts) {
      seen.push(a.providerAlertId);
      const r = await upsertAlert(tx as unknown as Sql, a, runId);
      counts[r]++;
    }
    await resolveZoneGeometry(tx as unknown as Sql, seen);
    await applyCancellationsAndSupersession(tx as unknown as Sql, alerts);
    if (complete) {
      await tx`
        UPDATE weather_alerts SET is_active = false
        WHERE provider_id = ${PROVIDER} AND is_active AND is_synthetic = false
          AND NOT (provider_alert_id = ANY(${seen}::text[]))`;
    }
  });

  const httpCache = { etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified") };
  const status = !complete || (counts.rejected > 0 && alerts.length > 0) ? "partial"
    : alerts.length > 0 ? "success_with_events"
    : counts.rejected > 0 ? "failed" : "success_no_events";
  await finishRun(sql, runId, PROVIDER, status, counts, {
    httpStatus: res.status, rawPayloadId: rawId, httpCache,
    errorDetail: rejects.length ? { rejects: rejects.slice(0, 50) } : undefined,
    error: rejects.length ? `${rejects.length} feature(s) rejected` : undefined,
  });
  lg.info({ status, ...counts }, "NWS ingestion complete");
  return { runId, status, counts };
}

async function storeRaw(sql: Sql, url: string, status: number, ctype: string | null, text: string, body: unknown) {
  const sha = createHash("sha256").update(text).digest("hex");
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO raw_payloads (provider_id, request_url, http_status, content_type, sha256, body)
    VALUES (${PROVIDER}, ${url}, ${status}, ${ctype}, ${sha}, ${sql.json(body as never)}) RETURNING id`;
  return row.id;
}

export async function upsertAlert(sql: Sql, a: NormalizedAlert, runId: string): Promise<"inserted" | "updated" | "unchanged"> {
  const geom = a.geometry ? JSON.stringify(a.geometry) : null;
  const [existing] = await sql<{ id: string; content_hash: string }[]>`
    SELECT id, content_hash FROM weather_alerts WHERE provider_id = ${a.providerId} AND provider_alert_id = ${a.providerAlertId}`;
  if (existing && existing.content_hash === a.contentHash) {
    await sql`UPDATE weather_alerts SET last_seen_at = now(), retrieved_at = now(), is_active = true WHERE id = ${existing.id}`;
    return "unchanged";
  }
  const values = {
    event_type: a.eventType, event_category: a.eventCategory, message_type: a.messageType, status: a.status,
    headline: a.headline, description: a.description, instruction: a.instruction, language: a.language,
    issuing_office: a.issuingOffice, sender_name: a.senderName, severity: a.severity, urgency: a.urgency,
    certainty: a.certainty, area_desc: a.areaDesc, sent_at: a.sentAt, effective_at: a.effectiveAt,
    onset_at: a.onsetAt, expires_at: a.expiresAt, ends_at: a.endsAt, snow_min_in: a.snowMinIn,
    snow_max_in: a.snowMaxIn, ice_max_in: a.iceMaxIn, source_url: a.sourceUrl, content_hash: a.contentHash,
  };
  let id: string;
  let result: "inserted" | "updated";
  if (existing) {
    await sql`
      UPDATE weather_alerts SET ${sql(values)},
        zone_codes = ${a.zoneCodes}, same_codes = ${a.sameCodes}, vtec = ${a.vtec}, references_ids = ${a.referencesIds},
        parse_notes = ${sql.json(a.parseNotes as never)},
        geom = CASE WHEN ${geom}::text IS NULL THEN NULL ELSE ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${geom}::text), 4326)) END,
        geom_source = CASE WHEN ${geom}::text IS NULL THEN 'unresolved' ELSE 'provider_polygon' END,
        last_seen_at = now(), retrieved_at = now(), is_active = true
      WHERE id = ${existing.id}`;
    id = existing.id;
    result = "updated";
  } else {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO weather_alerts ${sql({ ...values, is_synthetic: a.providerId === "synthetic", provider_id: a.providerId, provider_alert_id: a.providerAlertId, country_code: a.countryCode, geom_source: geom ? "provider_polygon" : "unresolved" })}
      RETURNING id`;
    id = row.id;
    await sql`
      UPDATE weather_alerts SET zone_codes = ${a.zoneCodes}, same_codes = ${a.sameCodes}, vtec = ${a.vtec},
        references_ids = ${a.referencesIds}, parse_notes = ${sql.json(a.parseNotes as never)},
        geom = CASE WHEN ${geom}::text IS NULL THEN NULL ELSE ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${geom}::text), 4326)) END
      WHERE id = ${id}`;
    result = "inserted";
  }
  await sql`
    INSERT INTO weather_alert_revisions (alert_id, content_hash, snapshot, ingestion_run_id)
    VALUES (${id}, ${a.contentHash}, ${sql.json(a as never)}, ${runId})
    ON CONFLICT (alert_id, content_hash) DO NOTHING`;
  return result;
}

/** Fill missing polygons from loaded NWS zone/county boundaries (UGC codes). */
export async function resolveZoneGeometry(sql: Sql, ids: string[]) {
  if (!ids.length) return;
  await sql`
    UPDATE weather_alerts a SET
      geom = z.geom, geom_source = 'resolved_zones'
    FROM (
      SELECT a2.id, ST_Multi(ST_Union(b.geom)) AS geom
      FROM weather_alerts a2
      JOIN geographic_boundaries b
        ON b.kind IN ('nws_forecast_zone','nws_county_zone') AND b.code = ANY(a2.zone_codes)
      WHERE a2.provider_id = ${PROVIDER} AND a2.provider_alert_id = ANY(${ids}::text[])
        AND a2.geom_source <> 'provider_polygon'
      GROUP BY a2.id
    ) z
    WHERE a.id = z.id`;
}

/** Cancel messages deactivate what they reference; Updates supersede what they reference. */
async function applyCancellationsAndSupersession(sql: Sql, alerts: NormalizedAlert[]) {
  for (const a of alerts) {
    if (!a.referencesIds.length) continue;
    if (a.messageType === "Cancel") {
      await sql`UPDATE weather_alerts SET is_active = false WHERE provider_id = ${PROVIDER} AND provider_alert_id = ANY(${a.referencesIds}::text[])`;
      await sql`UPDATE weather_alerts SET is_active = false WHERE provider_id = ${PROVIDER} AND provider_alert_id = ${a.providerAlertId}`;
    } else if (a.messageType === "Update") {
      await sql`
        UPDATE weather_alerts SET is_active = false,
          superseded_by = (SELECT id FROM weather_alerts WHERE provider_id = ${PROVIDER} AND provider_alert_id = ${a.providerAlertId})
        WHERE provider_id = ${PROVIDER} AND provider_alert_id = ANY(${a.referencesIds}::text[])`;
    }
  }
}
