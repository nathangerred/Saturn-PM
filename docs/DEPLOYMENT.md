# Deployment

Nothing has been deployed and no billable resources have been created. This is the proposed topology; each paid item needs product-owner approval.

## Free MVP path ($0)

| Piece | Service | Limits to know |
|---|---|---|
| Database + auth | Supabase Free | 500 MB (we use ~95 MB with all NWS boundaries); pauses after about a week of low activity, which hourly jobs should prevent; 50k monthly users |
| Scheduled jobs | GitHub Actions (`.github/workflows/jobs.yml`) | Hourly; runs can start 10 to 30 min late; ~2,000 free minutes/month on private repos (hourly runs use roughly 1,500) |
| Dashboard | Render free web service | Sleeps when idle; first load ~1 min |

Accounts (all free, no card required as of Dec 2026; stop if any signup asks for payment details):

1. **Supabase**: sign up, create project "storm-intelligence" (Free plan), enable the PostGIS extension, copy the *session pooler* connection string.
2. **GitHub**: in the repository settings add secrets `DATABASE_URL` and `NWS_CONTACT_EMAIL`, optional `NTFY_TOPIC_URL`, and variable `JOBS_ENABLED=true`. Add the same notification secrets to the workflow env when ready.
3. **Render**: sign up with GitHub, New Web Service from this repo, Free instance, build `pnpm install && pnpm build`, start `pnpm start`, env `DATABASE_URL`, `APP_BASE_URL`, `NEXT_PUBLIC_MAP_STYLE_URL`.
4. **ntfy**: install the ntfy app, subscribe to the topic in `NTFY_TOPIC_URL`. No account.

Then run `pnpm db:migrate`, `pnpm geo:nws-zones` and `pnpm geo:population` once against the Supabase database (from any machine with `DATABASE_URL` set); the scheduled workflow takes over from there. `pnpm job <name>` runs any job once by hand.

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
