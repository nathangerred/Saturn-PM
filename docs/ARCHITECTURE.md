# Architecture

## Overview

```
                 ┌───────────────────────────── Worker (Node, long-running) ─────────────────────────────┐
 NWS API ───────▶│ provider adapter → Zod validation → normalize → upsert + revisions → zone geometry     │
 ECCC (Ph.3) ───▶│        (fetchWithRetry: timeout, backoff, Retry-After, ETag)          │               │
 WPC  (Ph.3) ───▶│                                                                        ▼               │
                 │ pg-boss cron / retries / singleton / dead-letter      storm consolidation (union-find) │
                 │                                                                        ▼               │
                 │                         geospatial impacts → opportunity scoring (Ph.4) → outbox (Ph.5)│
                 └───────────────────────────────────────────┬────────────────────────────────────────────┘
                                                             │
                                               PostgreSQL + PostGIS (Supabase)
                                                             │
                 ┌───────────────────────────── Next.js (Vercel or container) ───────────────────────────┐
                 │ Server components read via src/lib/queries.ts · API routes · server actions (enqueue) │
                 │ MapLibre map (client) · role checks server-side (src/lib/auth.ts)                     │
                 └───────────────────────────────────────────────────────────────────────────────────────┘
```

The dashboard never triggers monitoring. The worker runs on its own schedule; the web app only reads data and enqueues manual jobs.

## Module map

| Concern | Location |
|---|---|
| Config (server-only, Zod-validated env) | `src/lib/env.ts` |
| HTTP resilience | `src/lib/http/fetch-with-retry.ts` |
| Provider adapters | `src/lib/weather/nws/{client,schema,normalize}.ts` |
| Shared hazard taxonomy | `src/lib/weather/event-types.ts` |
| Alert text accumulation parsing | `src/lib/weather/accumulation-parser.ts` |
| Ingestion jobs and run log | `src/lib/ingestion/{nws-alerts,runs,health}.ts` |
| Storm clustering (pure) and persistence | `src/lib/storms/{cluster,consolidate}.ts` |
| Opportunity scoring (pure) and defaults | `src/lib/scoring/{score,config}.ts` |
| Auth and roles | `src/lib/auth.ts` |
| Read models for UI | `src/lib/queries.ts` |
| Job enqueueing from the web app | `src/lib/jobs.ts` |
| Worker entry | `worker/index.ts` |
| Schema | `db/migrations/*.sql` |

Pure logic (parsing, normalization, clustering, scoring) has no I/O and is unit-tested directly. Persistence code is integration-tested against real PostGIS.

## Ingestion run outcomes

Every attempt writes a `weather_ingestion_runs` row with one of:

| Status | Meaning | Effect on stored alerts |
|---|---|---|
| `success_with_events` | Valid feed with alerts | Upsert; deactivate absent alerts |
| `success_no_events` | Valid, empty feed | Deactivate all live alerts for that provider |
| `not_modified` | 304 | None |
| `partial` | Some features rejected, or unexpected pagination | Upsert valid ones; no absence-based expiry if incomplete |
| `failed` | HTTP 4xx, or every feature rejected | None |
| `provider_unavailable` | Timeout, network error, 5xx, 429 after retries | None |
| `unsupported_format` | Not JSON or envelope schema mismatch | None |

`weather_providers.consecutive_failures` drives the Failing state and admin alerts. The UI distinguishes "no storms" (successful empty feed) from "unknown" (stale or failed source).

## Concurrency and idempotency

- pg-boss `singleton` queue policy plus a Postgres advisory lock per job: two runs never overlap, even across worker replicas.
- Alerts upsert on `(provider_id, provider_alert_id)`. A content hash of material fields decides insert, update or unchanged. Revisions are unique on `(alert_id, content_hash)`.
- Notifications (Phase 5) use `notification_outbox.fingerprint` with a unique constraint, so a retried job cannot send twice.
- On boot the worker enqueues an immediate ingestion, so downtime is caught up without duplicates.

## Data model highlights

- `weather_alerts` keeps provider wording (`event_type`) and a normalized `event_category`; issuance, effective, onset, expiry and end times are separate columns.
- `storms` hold a stable `code` (`WS-2026-0001`), meteorological `lifecycle_status`, and `verified_name` set only through `storm_name_verifications`.
- `campaign_opportunities` are unique per storm + brand + market + phase; score history lives in `opportunity_score_revisions`. Opportunity status is independent of storm lifecycle.
- Money is integer cents. All timestamps are `timestamptz` in UTC.

## Security

- Secrets only in server environment variables; `system_settings` never holds credentials.
- Fail-closed auth (D-007). Server-side role checks on API routes and server actions; admin-only manual job runs.
- Weather text and future news content are treated as untrusted: rendered as text (React escaping), HTML-escaped in map popups, and fenced as data in future AI prompts.
- Row-level security will be enabled on Supabase tables when Supabase Auth is wired; the server uses a role that bypasses RLS only in the worker.
