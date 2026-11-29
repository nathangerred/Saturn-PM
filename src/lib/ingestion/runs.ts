import type { Sql } from "postgres";

export type RunStatus =
  | "running" | "success_with_events" | "success_no_events" | "not_modified"
  | "partial" | "failed" | "unsupported_format" | "provider_unavailable";

export const SUCCESS_STATUSES: ReadonlySet<RunStatus> = new Set([
  "success_with_events", "success_no_events", "not_modified", "partial",
]);

export interface RunCounts {
  retrieved: number; inserted: number; updated: number; unchanged: number; rejected: number;
}

export async function startRun(sql: Sql, providerId: string, trigger: string, correlationId: string, jobId?: string) {
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO weather_ingestion_runs (provider_id, trigger, correlation_id, job_id)
    VALUES (${providerId}, ${trigger}, ${correlationId}, ${jobId ?? null}) RETURNING id`;
  await sql`UPDATE weather_providers SET last_attempt_at = now() WHERE id = ${providerId}`;
  return row.id;
}

export async function finishRun(
  sql: Sql,
  runId: string,
  providerId: string,
  status: RunStatus,
  counts: RunCounts,
  extra: { httpStatus?: number; error?: string; errorDetail?: unknown; rawPayloadId?: string; httpCache?: Record<string, string | null> } = {},
) {
  const ok = SUCCESS_STATUSES.has(status);
  await sql`
    UPDATE weather_ingestion_runs SET
      finished_at = now(), status = ${status}, http_status = ${extra.httpStatus ?? null},
      records_retrieved = ${counts.retrieved}, records_inserted = ${counts.inserted},
      records_updated = ${counts.updated}, records_unchanged = ${counts.unchanged},
      records_rejected = ${counts.rejected}, error_message = ${extra.error ?? null},
      error_detail = ${extra.errorDetail ? sql.json(extra.errorDetail as never) : null},
      raw_payload_id = ${extra.rawPayloadId ?? null}
    WHERE id = ${runId}`;
  if (ok) {
    await sql`
      UPDATE weather_providers SET last_success_at = now(), consecutive_failures = 0,
        http_cache = ${sql.json((extra.httpCache ?? {}) as never)}
      WHERE id = ${providerId}`;
  } else {
    await sql`UPDATE weather_providers SET consecutive_failures = consecutive_failures + 1 WHERE id = ${providerId}`;
  }
}
