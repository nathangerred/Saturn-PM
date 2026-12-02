# Deployment

Nothing has been deployed and no billable resources have been created. This is the proposed topology; each paid item needs product-owner approval.

## Free MVP path ($0)

| Piece | Service | Limits to know |
|---|---|---|
| Database + auth | Supabase Free | 500 MB (we use ~95 MB with all NWS boundaries); pauses after about a week of low activity, which hourly jobs should prevent; 50k monthly users |
| Scheduled jobs | GitHub Actions (`.github/workflows/jobs.yml`) | Hourly; runs can start 10 to 30 min late; ~2,000 free minutes/month on private repos (hourly runs use roughly 1,500) |
| Dashboard | Render free web service | Sleeps when idle; first load ~1 min |

Steps: create the Supabase project (enable PostGIS), run `pnpm db:migrate` and `pnpm geo:nws-zones` against it, add the `DATABASE_URL` and `NWS_CONTACT_EMAIL` repository secrets, set the repository variable `JOBS_ENABLED=true`, then deploy the web app with the same `DATABASE_URL`. `pnpm job <name>` runs any job once by hand.

Cheapest dependable upgrade (~$5/month): one small always-on host (Railway or a Hetzner VPS) running the web app and `pnpm worker` (30-minute cadence, on time), still on Supabase Free. Move to Supabase Pro ($25/month) for backups and no pause risk before the client relies on it daily.

## Topology (production)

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
