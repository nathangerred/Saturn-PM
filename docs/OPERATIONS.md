# Operations

## Health signals

- `/api/health`: database reachability (for uptime monitors). Exposes no data.
- System Health page: per-source state (Healthy, Stale, Failing, No data yet, Not implemented), last success, last attempt, recent runs with counts and errors.
- Logs: JSON (pino) with `correlationId` per job run; credentials and recipients are redacted.

## Common situations

| Symptom | Meaning | Action |
|---|---|---|
| NWS "Provider unavailable" | Network error, timeout, 5xx or 429 after 4 attempts | Usually transient. Data already stored stays active. If it persists past the failure threshold, check egress, DNS, NWS status. |
| "Unsupported format" | Response was not JSON or the envelope changed | Inspect the raw payload (`raw_payloads`) linked from the run; update `schema.ts`. |
| Many rejected features | Provider changed a field shape | Run errors list the first rejection reasons. |
| Alert shows "unresolved" geometry | Zone shapefiles not loaded, or NWS published a new zone version | System Health shows a reference geography warning. Update the manifest in `src/lib/geo/nws-zones.ts` if needed, then run `pnpm geo:nws-zones`. |
| Stale but no failures | Worker not running | Check the worker host; on restart it ingests immediately. |

Manual run: System Health, "Run now" (admins only). Failed jobs retry three times with exponential backoff, then go to the `dead.letter` queue, which logs them.

## Retention (policy; cleanup job not yet implemented)

| Data | Keep |
|---|---|
| `raw_payloads` | 30 days |
| `weather_ingestion_runs` | 180 days |
| Alerts, revisions, storms, opportunities, audit logs | Indefinitely |
| pg-boss completed jobs | pg-boss defaults |

## Backup and recovery

- Supabase Pro: daily backups; enable point-in-time recovery for production.
- Restore drill: restore into staging, run `pnpm db:migrate` (no-op if current), start a worker against it, confirm System Health.
- After worker downtime: nothing to do. The worker ingests on boot, absence-based expiry only applies to complete feeds, and notification fingerprints prevent duplicates.
