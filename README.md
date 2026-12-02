# Storm Intelligence

Weather-driven marketing intelligence for Saturn Lounge. First client: Douglas Dynamics (WESTERN, FISHER, SnowEx).

Monitors winter weather across the US and Canada, consolidates alerts into storms, matches them to brand territories and dealers, and recommends human-approved, geographically targeted campaigns. It never launches campaigns or spends money on its own.

## Current state

| Area | Status |
|---|---|
| NWS alert ingestion | Built, tested, and **live-verified** against api.weather.gov (Dec 1, 2026) |
| Named storm watcher | Built and live-verified: Weather Channel names apply automatically from headlines |
| Early signals | NWS Hazardous Weather Outlooks (41 offices publish them); live-verified |
| Impact tiers | Major / significant storms flagged; 1 to 3 inch events stay quiet |
| Storm consolidation | Built and tested (deterministic, stable IDs, merge/split/lock) |
| Opportunity scoring engine | Built and unit-tested; not yet generating opportunities (needs territory data) |
| NWS zone geometry | Built and live-verified: 4,080 forecast zones and 3,269 county zones from NWS, MD5-checked |
| Dashboard | Rough functional draft: overview, map, storms, storm detail, system health |
| Auth | Fail-closed; dev mode only until Supabase is connected |
| ECCC, WPC, observations, named storms, notifications, exports | Not built. See [ROADMAP](docs/ROADMAP.md). |

## Quick start

See [DEVELOPMENT.md](docs/DEVELOPMENT.md).

```bash
pnpm install && cp .env.example .env.local
set -a; . ./.env.local; set +a
pnpm db:migrate && pnpm geo:nws-zones && pnpm geo:population && ALLOW_SYNTHETIC_DATA=true pnpm db:seed
pnpm dev & pnpm worker
```

## Docs

- [ARCHITECTURE](docs/ARCHITECTURE.md)
- [DATA_SOURCES](docs/DATA_SOURCES.md): provider research, licensing, limitations
- [DECISIONS](docs/DECISIONS.md): architecture decision log
- [ROADMAP](docs/ROADMAP.md): phases and open questions
- [DEVELOPMENT](docs/DEVELOPMENT.md) · [DEPLOYMENT](docs/DEPLOYMENT.md) · [OPERATIONS](docs/OPERATIONS.md)
