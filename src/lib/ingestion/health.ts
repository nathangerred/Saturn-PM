import type { Sql } from "postgres";
import { log } from "../log";

/** Providers with a working ingestion job. Others are registered but not built yet. */
export const IMPLEMENTED_PROVIDERS: ReadonlySet<string> = new Set(["nws_alerts", "named_storms", "nws_hwo"]);

export type SourceState = "healthy" | "stale" | "failing" | "never_run" | "disabled";

export interface SourceHealth {
  id: string;
  name: string;
  kind: string;
  enabled: boolean;
  state: SourceState;
  lastSuccessAt: Date | null;
  lastAttemptAt: Date | null;
  consecutiveFailures: number;
  freshnessMinutes: number;
  ageMinutes: number | null;
  lastStatus: string | null;
  lastError: string | null;
  lastRetrieved: number | null;
  scheduleCron: string | null;
}

export function classifySource(s: { enabled: boolean; last_success_at: Date | null; last_attempt_at: Date | null; consecutive_failures: number; freshness_minutes: number; failure_alert_after: number }, now = Date.now()): SourceState {
  if (!s.enabled) return "disabled";
  if (!s.last_attempt_at) return "never_run";
  if (s.consecutive_failures >= s.failure_alert_after) return "failing";
  if (!s.last_success_at || (now - s.last_success_at.getTime()) / 60_000 > s.freshness_minutes) return "stale";
  return "healthy";
}

export async function getSourceHealth(sql: Sql, includeInternal = false): Promise<SourceHealth[]> {
  const rows = await sql<{
    id: string; name: string; kind: string; enabled: boolean; schedule_cron: string | null; freshness_minutes: number;
    failure_alert_after: number; last_success_at: Date | null; last_attempt_at: Date | null; consecutive_failures: number;
    last_status: string | null; last_error: string | null; last_retrieved: number | null;
  }[]>`
    SELECT p.*, r.status AS last_status, r.error_message AS last_error, r.records_retrieved AS last_retrieved
    FROM weather_providers p
    LEFT JOIN LATERAL (SELECT status, error_message, records_retrieved FROM weather_ingestion_runs WHERE provider_id = p.id ORDER BY started_at DESC LIMIT 1) r ON true
    WHERE ${includeInternal} OR p.id NOT IN ('manual','synthetic')
    ORDER BY p.id`;
  const now = Date.now();
  return rows.map((s) => ({
    id: s.id, name: s.name, kind: s.kind, enabled: s.enabled, state: classifySource(s, now),
    lastSuccessAt: s.last_success_at, lastAttemptAt: s.last_attempt_at, consecutiveFailures: s.consecutive_failures,
    freshnessMinutes: s.freshness_minutes, ageMinutes: s.last_success_at ? Math.round((now - s.last_success_at.getTime()) / 60_000) : null,
    lastStatus: s.last_status, lastError: s.last_error, lastRetrieved: s.last_retrieved, scheduleCron: s.schedule_cron,
  }));
}

/**
 * Periodic health check. For now it records state changes in the audit log;
 * Phase 5 routes 'failing' transitions into the notification outbox.
 */
export async function checkSourceHealth(sql: Sql) {
  const health = await getSourceHealth(sql);
  for (const h of health.filter((x) => x.enabled && x.state === "failing")) {
    log.error({ provider: h.id, failures: h.consecutiveFailures, lastError: h.lastError }, "Weather source failing");
    await sql`
      INSERT INTO audit_logs (actor_kind, action, entity_type, entity_id, after)
      SELECT 'worker', 'source.failing', 'weather_provider', ${h.id}, ${sql.json({ failures: h.consecutiveFailures, lastError: h.lastError })}
      WHERE NOT EXISTS (
        SELECT 1 FROM audit_logs WHERE entity_type = 'weather_provider' AND entity_id = ${h.id}
          AND action = 'source.failing' AND created_at > now() - interval '6 hours')`;
  }
  return health.map((h) => ({ id: h.id, state: h.state }));
}
