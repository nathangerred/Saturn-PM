import type { Sql } from "postgres";

export type AlertEventType =
  | "named_storm_announced" | "named_storm_matched" | "major_storm" | "storm_upgraded"
  | "early_signal" | "source_failing" | "source_recovered";

export interface AlertEventInput {
  fingerprint: string;
  type: AlertEventType;
  priority: "high" | "normal" | "low";
  title: string;
  body: string;
  url?: string | null;
  stormId?: string | null;
  sightingId?: string | null;
  isSynthetic?: boolean;
}

/**
 * Record something people may need to hear about. Idempotent on fingerprint, so a
 * retried job or a re-run never produces a second event. Returns true if new.
 */
export async function emitEvent(sql: Sql, e: AlertEventInput): Promise<boolean> {
  const rows = await sql`
    INSERT INTO alert_events (fingerprint, type, priority, title, body, url, storm_id, sighting_id, is_synthetic)
    VALUES (${e.fingerprint}, ${e.type}, ${e.priority}, ${e.title}, ${e.body}, ${e.url ?? null},
            ${e.stormId ?? null}, ${e.sightingId ?? null}, ${e.isSynthetic ?? false})
    ON CONFLICT (fingerprint) DO NOTHING RETURNING id`;
  return rows.length > 0;
}
