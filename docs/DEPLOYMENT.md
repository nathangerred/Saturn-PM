# Deployment

Nothing has been deployed and no billable resources have been created. This is the proposed topology; each paid item needs product-owner approval.

## Topology

| Component | Proposed | Notes |
|---|---|---|
| Database | Supabase Postgres (Pro) with PostGIS | Free tier pauses idle projects: unacceptable for monitoring. Separate projects for staging and production. |
| Web app | Vercel Pro, or the same container host as the worker | Vercel Hobby is for non-commercial use. |
| Worker | Railway, Render or Fly.io, one always-on instance | Session-mode DB connection required (D-002). Container: `node` + `pnpm worker`. |
| Email | Resend | Verified sending domain |
| Push | Pushover | App token + user/group key |
| Tiles | See D-009 | |

## Environments

`local` (Postgres on your machine, dev auth, synthetic data allowed), `staging` and `production` (separate Supabase projects and credentials, `ALLOW_SYNTHETIC_DATA=false`, `AUTH_MODE` unset).

## Release steps

1. CI green (lint, typecheck, unit, integration, build).
2. `pnpm db:migrate` against the target database (run from CI or the worker host before starting new code). Migrations are transactional and forward-only.
3. Deploy web app, then restart the worker (graceful shutdown waits up to 30s for in-flight jobs).
4. Check `/api/health` and the System Health page; trigger a manual NWS run.

## Worker requirements

- Always on; restart policy "always".
- `DATABASE_URL` must be a direct or session-pooler connection string (not the transaction pooler on port 6543).
- One replica is enough; more are safe (singleton queues + advisory locks) but unnecessary.
