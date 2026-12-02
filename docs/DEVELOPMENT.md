# Development

## Prerequisites

- Node 22.12+ and pnpm
- PostgreSQL 15+ with PostGIS 3 (local install or Docker)

Docker option:

```bash
docker run -d --name storm-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgis/postgis:16-3.4
docker exec storm-pg psql -U postgres -c "CREATE DATABASE storm_intel" -c "CREATE DATABASE storm_intel_test"
```

## Setup

```bash
pnpm install                       # also copies the MapLibre worker into public/vendor
cp .env.example .env.local         # set DATABASE_URL, NWS_CONTACT_EMAIL, AUTH_MODE=dev
set -a; . ./.env.local; set +a     # scripts read process env
pnpm db:migrate
pnpm geo:nws-zones                 # NWS zone + county boundaries (~45 MB download, ~30s); needed for zone-based alerts
pnpm geo:population                # Census tract centers + county estimates (~6 MB); needed for budget recommendations
ALLOW_SYNTHETIC_DATA=true pnpm db:seed   # optional synthetic fixtures, clearly labelled
```

## Run

```bash
pnpm dev        # dashboard at http://localhost:3000
pnpm worker     # background jobs: ingests NWS immediately, then on schedule
```

## Test

```bash
pnpm lint && pnpm typecheck
pnpm test:unit
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/storm_intel_test pnpm test:integration
```

Integration tests drop and recreate the `public` schema of `TEST_DATABASE_URL`. Never point it at a real database. They are skipped when the variable is unset.

## Live provider checks (not run in CI)

```bash
NWS_CONTACT_EMAIL=you@example.com pnpm smoke:nws        # validates live NWS responses, writes nothing
NWS_CONTACT_EMAIL=you@example.com pnpm fixtures:record  # saves timestamped real responses to tests/fixtures/recorded/
```

Behind a proxy (including Claude Code cloud sessions), Node's built-in `fetch` ignores `HTTPS_PROXY` unless you set `NODE_USE_ENV_PROXY=1` (Node 22.21+/24). In cloud sessions also set `NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`. After a container restart, start Postgres again (`pg_ctlcluster 16 main start`).

## Conventions

- Pure logic (no I/O) in `src/lib/**`; I/O at the edges. Pure modules get unit tests; persistence gets integration tests.
- No floating-point money: integer cents.
- New schema changes go in a new numbered migration. Never edit an applied migration (the runner rejects checksum changes).
- Synthetic data: `is_synthetic = true`, `[SYNTHETIC]` labels, never in production.
