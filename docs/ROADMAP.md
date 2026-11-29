# Roadmap

Status as of Nov 29, 2026.

## Phase 0: Discovery and architecture (mostly done)

- [x] Requirements review, architecture, decision log
- [x] Provider research (documented in DATA_SOURCES.md)
- [ ] **Live verification of provider responses.** Blocked: this session's network allowed no weather hosts. Run `pnpm smoke:nws` and `pnpm fixtures:record` from a networked machine, or approve network access for the cloud environment.

## Phase 1: Foundation (mostly done)

- [x] Next.js + TypeScript + Tailwind scaffold
- [x] PostGIS schema and checksummed migrations
- [x] Synthetic seed data, isolated and labelled
- [x] Dashboard shell: sidebar, top bar, overview, storm tracker, storm detail, system health, brands, dealers
- [x] Fail-closed auth with dev mode
- [ ] Supabase project and Supabase Auth (needs your account decision)
- [ ] CI run on GitHub (workflow committed; first run pending)

## Phase 2: US weather intelligence (in progress)

- [x] NWS active alert ingestion: validation, normalization, revisions, cancellations, supersession, expiry, conditional requests, advisory lock
- [x] Ingestion run log and source health
- [x] Deterministic storm consolidation with stable IDs, merge, split, lock
- [x] Live alert map with layer toggles and freshness note
- [ ] NWS zone and county shapefile loader (resolves geometry-less alerts)
- [ ] Live verification against api.weather.gov
- [ ] Freshness thresholds surfaced on storm records

## Phase 3: Forecast and Canadian coverage

- [ ] NDFD gridpoint sampling for snowfall and ice (first quantitative source)
- [ ] ECCC CAP alerts (English/French, cm to inches)
- [ ] WPC WSSI polygons, then PWPF if justified
- [ ] Observed snowfall: NWS LSR, then NOHRSC
- [ ] Manual named-storm verification UI with audit trail

## Phase 4: Marketing intelligence

- [ ] Dealer and territory CSV import with validation report
- [ ] Census/StatCan boundary loaders (counties, CBSAs, ZCTAs, FSAs)
- [ ] Storm impact precomputation, market and dealer matching
- [ ] Opportunity generation using the existing scoring engine
- [ ] Approval workflow, audit trail, targeting export (CSV, GeoJSON, ZCTA/county lists)

## Phase 5: Notifications

- [ ] Outbox processor, Pushover, Resend email, fingerprint dedupe, cooldowns, quiet hours
- [ ] Admin alerts on persistent source failure
- [ ] Optional Twilio SMS

## Phase 6: Hardening · Phase 7: UI refinement

Per the brief. UI work continues alongside every phase.

## Open questions for the product owner

1. **Network access for development.** Approve network access for this cloud environment (from claude.ai on a computer) or run the smoke scripts yourself.
2. **Hosting and cost.** Supabase Pro (the free tier pauses idle projects, which is unacceptable for monitoring), a worker host (Railway, Render or Fly, about $5 to $10/month), and Vercel Pro (Hobby is for non-commercial use) or a container host for the web app. Nothing has been created or billed.
3. **Budget unit.** Is $300/$500 per storm, per brand, or per market?
4. **Territory and dealer data.** What exists today, in what format, and do dealers carry multiple brands?
5. **Market definition and DSP targeting.** Does Propellant Media (or the eventual DSP) target by ZIP, county, DMA or radius? DMAs require licensed data.
6. **Named storms.** Is manual verification acceptable for MVP, with an optional paid news API later?
7. **Accounts and recipients.** Pushover, Resend sending domain, NWS contact email, notification recipients.
8. **Basemap.** Approve D-009 recommendation.
