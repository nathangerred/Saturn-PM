# Architecture Decision Log

Each entry: context, decision, consequences. Status is Accepted, Proposed (needs product owner input) or Superseded.

## D-001 Single repository: Next.js app plus a worker process (Accepted)

One package, two entry points: `next` for the dashboard/API and `worker/index.ts` for background jobs. Both import the same `src/lib`. A monorepo (Turborepo, workspaces) adds tooling without benefit at this size. Revisit if a second deployable appears.

## D-002 Background jobs: pg-boss in a dedicated long-running worker (Accepted)

Options evaluated:

| Option | Pros | Cons |
|---|---|---|
| **pg-boss worker (chosen)** | Uses the same Postgres; cron, retries with backoff, singleton queues, dead-letter; jobs can be created inside DB transactions; fully testable locally; no extra vendor | We host and monitor one always-on process (about $5 to $10/month) |
| Supabase pg_cron + Edge Functions | No extra host | Deno runtime (code sharing with Node is awkward), execution time limits, weaker retry/observability, raster processing impractical |
| Trigger.dev / Inngest | Managed retries, good dashboards, long runs | Extra vendor and billing, more moving parts, harder offline testing |
| n8n | Visual workflows | Business logic leaves version-controlled, tested TypeScript; poor fit for geospatial code |
| Vercel Cron | Simple | Serverless limits; tied to request lifecycle; not suitable for GRIB/raster work |

Consequences: the worker must connect through a **session-mode** connection (Supabase direct connection or session pooler), not the transaction pooler, because pg-boss and our advisory locks need session state.

## D-003 Data access: SQL migrations + postgres.js, no ORM (Accepted)

The domain is PostGIS-heavy (`ST_DWithin`, `ST_Union`, geography casts). ORMs add little there. Migrations are plain SQL, forward-only, checksummed (`src/lib/migrations.ts`). Inputs and outputs are validated with Zod at the boundaries. Queries are parameterized via tagged templates.

## D-004 Geometry storage (Accepted)

`geometry(MultiPolygon|Point, 4326)` for storage and interchange; cast to `geography` for distance and area math. GiST indexes on every geometry column. Intersections are precomputed into `storm_geographic_impacts`, never computed per page view.

## D-005 Missing data is unknown, never zero or favorable (Accepted)

The alert-text parser only returns explicit numbers. Missing amounts, unknown freshness, unknown market priority and unverified territories all score low and are flagged `missing`. Unknown freshness fails the freshness gate.

## D-006 Storm consolidation is deterministic (Accepted)

Union-find over active snow/ice alerts. Two alerts link when their impact windows overlap (12h tolerance) **and** they either share a VTEC event key (office.phenomenon.significance.ETN) or their areas are within 100 km (PostGIS `ST_DWithin` on geography). Existing storm IDs are preserved; merges keep the oldest; splits keep the ID with the larger share; manually locked storms are never reassigned. Alerts with no geometry and no shared VTEC are not guessed into a neighboring storm. AI is not involved. Parameters are configurable.

Open question: 100 km may merge two genuinely separate systems in a busy pattern (e.g. lake-effect bands plus a separate clipper). We will tune with real data.

## D-007 Authentication: fail closed until Supabase is connected (Accepted, partial)

`getCurrentUser()` returns a local admin only when `AUTH_MODE=dev` and `NODE_ENV !== 'production'`. Otherwise it returns nobody, so every page and API denies access. Verified: `next start` with dev auth set shows the sign-in-required page. Supabase Auth wiring needs a Supabase project (see the questions in ROADMAP.md).

## D-008 High priority requires a weather ceiling (Accepted)

The provisional 100-point model let a 6-inch event reach 80+ through territory, market and timing points, which contradicts the brief's "8+ inches = high priority." Rule added: high priority needs at least 8 inches of snow or 0.25 inches of ice (configurable `highPriorityMin`); otherwise it is capped at standard. Every opportunity also passes explicit gates (freshness, evidence, brand eligibility, geographic relevance, duplicates, campaign window). A failed gate caps classification at "prepare" with a $0 recommendation.

## D-009 Basemap (Proposed)

Free public tile servers can have usage restrictions and no SLA. Options: OpenFreeMap (free, no key, no SLA), MapTiler or Stadia (paid tiers with SLA), or self-hosted Protomaps PMTiles on object storage (small fixed storage cost, no per-view fees). Recommendation: OpenFreeMap for development and staging, self-hosted PMTiles for production. The map works without a basemap (data layers on a plain background).

## D-010 Synthetic data isolation (Accepted)

Synthetic records carry `is_synthetic = true`, a `[SYNTHETIC]` headline, `urn:synthetic:` IDs, `SYN-` storm codes, and are clustered separately from live alerts. They are loaded and displayed only with `ALLOW_SYNTHETIC_DATA=true`, and the seed refuses to load them when `NODE_ENV=production`. Live expiry logic never touches synthetic rows.

## D-011 Named storms: manual verification first (Proposed)

See DATA_SOURCES.md section 5. Needs approval before any paid news search integration.

## D-012 Money (Accepted) and budget unit (Open)

All amounts are integer cents. Recommendations are never multiplied across brands or markets and presented as authorized spend. Whether $300/$500 applies per storm, per brand or per market is unresolved; the opportunity record is per storm + brand + market + phase, and the UI will show recommendations unaggregated until you decide.

## D-013 Fonts and offline builds (Accepted)

`next/font/google` downloads fonts at build time, which fails in restricted networks and CI. We use a system font stack with Inter if installed. Self-host a font later if the design calls for it.

## D-014 MapLibre worker (Accepted)

MapLibre v6 locates its web worker via `import.meta.url`, which bundlers rewrite. The worker file is copied to `public/vendor/` on install/build and set with `setWorkerUrl`. MapLibre's unlayered CSS also overrides Tailwind v4 layered utilities, so the map container uses inline positioning.

## D-015 Named storms apply automatically from Weather Channel headlines (Accepted, Dec 2, 2026)

Product owner decision. Confirmation rule and matching are in DATA_SOURCES.md section 5. Supersedes D-011 (manual-first). Manual correction and rejection remain available through the audit trail.

## D-016 Impact tiers and trigger reasons (Accepted, Dec 2, 2026)

Storms carry an impact tier: major (8"+ representative snow, 0.25"+ ice, or blizzard/ice storm warning), significant (4"+, 0.1"+ ice, or winter storm/lake-effect warning), minor (no alert). Opportunities carry trigger reasons (`named_storm`, `major_snow`, `significant_snow`, `ice`). A named storm in territory is an opportunity on its own (at least "standard" when all gates pass) but is labelled differently from snowfall triggers. Not yet adjusted for local snowfall norms: 8" in Flagstaff or Anchorage is routine. Climatology-relative tiers are a planned refinement; territory filtering will suppress out-of-territory alerts once territories are imported.

## D-017 Storm continuity across NWS updates (Accepted)

NWS issues updates as new alerts with new IDs. An unassigned alert inherits the storm of the alert it references or supersedes, or of any alert sharing its VTEC event number, so storm IDs are stable for a storm's life. Storm amounts are computed from active alerts only, so downgrades lower the storm's numbers.

## D-018 Alert events before notifications (Accepted)

Things people should hear about are recorded once in `alert_events` (fingerprinted). The Phase 5 dispatcher fans events out to recipients and channels through `notification_outbox`, applying preferences, quiet hours and territory filters. This keeps detection testable without credentials.

## D-019 Free hosting via run-once jobs (Accepted)

`pnpm job <name>` runs any job once, so a scheduler such as GitHub Actions can replace the always-on worker for a $0 MVP. Both use the same code, locks and idempotency.

## D-020 Budget is a per-storm recommendation with rationale (Accepted, Dec 2, 2026)

Product owner decision: no budget ledger or authorization tracking; recommend an amount per storm (per brand campaign) and explain it. Inputs: significance (named, major, significant) and addressable market (residents inside the footprint). Base: significant $300, named $350, major $400, named + major $450; market adjustment -$50 (under 250K residents) to +$100 (3M+); clamped to $300 to $500; under 50K residents or minor events: no spend recommended. Area is shown for context and targeting choice (ZIP list at 250K+ residents, dealer pins below) but does not raise spend. All values are configurable in `src/lib/budget/recommend.ts`.

Residents are counted from 2020 Census tract centers of population inside the footprint. County area-weighting was tried first and rejected: it credited a High Sierra storm with 564K residents (valley populations of mountain counties); tract centers give about 7K, which is right. County estimates (Vintage 2025, Vintage 2021 for Connecticut's legacy counties) are kept for county-level market context.

## D-021 Notifications: event log, outbox, pluggable channels (Accepted, Dec 2, 2026)

Channels: ntfy (free push, default), Pushover (paid after trial), email via Resend, Slack/Teams-style webhooks. Each turns on when its environment settings exist; secrets never enter the database. Defaults: push gets high priority only (named storms, major storms in real markets); email and webhooks also get normal (early signals, significant storms). Major-storm events over fewer than 50K residents are downgraded so remote mountain storms do not push. Events older than 6 hours are not sent when first seen, so enabling a channel does not flood it. Quiet hours and territory filters come later.
