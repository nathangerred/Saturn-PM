-- Storm Intelligence: foundation schema
-- All timestamps are timestamptz stored in UTC. Money is integer cents.
-- Geometry is stored as geometry(…, 4326); distance/area math casts to geography.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Tenancy and users (kept minimal: one organization, several clients)
-- ---------------------------------------------------------------------------
CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- app_users.id matches Supabase auth.users.id in hosted environments.
-- No FK to auth schema so local Postgres works without Supabase.
CREATE TABLE app_users (
  id          uuid PRIMARY KEY,
  email       text NOT NULL UNIQUE,
  full_name   text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organization_memberships (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('admin','marketing_manager','viewer')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE clients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            text NOT NULL,
  slug            text NOT NULL,
  is_synthetic    boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, slug)
);

CREATE TABLE brands (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name          text NOT NULL,
  slug          text NOT NULL,
  color_hex     text CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  website_url   text,
  logo_url      text,
  default_budget_cents integer CHECK (default_budget_cents >= 0),
  preferences   jsonb NOT NULL DEFAULT '{}'::jsonb,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, slug)
);

-- ---------------------------------------------------------------------------
-- Dealers and territories (business data; never inferred)
-- ---------------------------------------------------------------------------
CREATE TABLE dealers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id        uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  external_id      text,
  name             text NOT NULL,
  address          text,
  city             text,
  region_code      text,          -- state or province (USPS / Canada Post code)
  postal_code      text,
  country_code     char(2) CHECK (country_code IN ('US','CA')),
  location         geometry(Point, 4326),
  geocode_source   text,          -- 'import' | 'geocoder:<name>' | 'manual'
  geocode_accuracy text,
  distributor      text,
  market_priority  smallint CHECK (market_priority BETWEEN 1 AND 5),
  service_radius_km numeric(7,2) CHECK (service_radius_km > 0),
  website_url      text,
  notes            text,
  active           boolean NOT NULL DEFAULT true,
  is_synthetic     boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, external_id)
);
CREATE INDEX dealers_location_gix ON dealers USING gist (location);

CREATE TABLE dealer_brands (
  dealer_id  uuid NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  verified   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (dealer_id, brand_id)
);

CREATE TABLE territories (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name          text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('brand_territory','custom_market','exclusion')),
  geom          geometry(MultiPolygon, 4326) NOT NULL,
  priority      smallint CHECK (priority BETWEEN 1 AND 5),
  verification_status text NOT NULL DEFAULT 'unverified'
                CHECK (verification_status IN ('unverified','verified')),
  source        text,
  is_synthetic  boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX territories_geom_gix ON territories USING gist (geom);

CREATE TABLE territory_brands (
  territory_id uuid NOT NULL REFERENCES territories(id) ON DELETE CASCADE,
  brand_id     uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  PRIMARY KEY (territory_id, brand_id)
);

-- ---------------------------------------------------------------------------
-- Reference geography (NWS zones, counties, CBSAs, ZCTAs, StatCan units)
-- ---------------------------------------------------------------------------
CREATE TABLE geographic_boundaries (
  id            bigserial PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN (
                  'nws_forecast_zone','nws_county_zone','nws_fire_zone','us_state','us_county',
                  'us_cbsa','us_zcta','ca_province','ca_census_division','ca_cma','ca_fsa',
                  'eccc_alert_region')),
  code          text NOT NULL,     -- e.g. WIZ066, 55079, 53220, M5V
  name          text NOT NULL,
  region_code   text,
  country_code  char(2) NOT NULL CHECK (country_code IN ('US','CA')),
  geom          geometry(MultiPolygon, 4326) NOT NULL,
  population    integer,
  source        text NOT NULL,     -- dataset + vintage, e.g. 'NWS z_05mr24'
  source_url    text,
  loaded_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, code)
);
CREATE INDEX geographic_boundaries_geom_gix ON geographic_boundaries USING gist (geom);

-- ---------------------------------------------------------------------------
-- Weather providers and ingestion runs
-- ---------------------------------------------------------------------------
CREATE TABLE weather_providers (
  id                 text PRIMARY KEY,        -- 'nws_alerts', 'eccc_alerts', ...
  name               text NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('alerts','forecast','observations','named_storms','notification')),
  enabled            boolean NOT NULL DEFAULT true,
  schedule_cron      text,
  freshness_minutes  integer NOT NULL CHECK (freshness_minutes > 0),
  failure_alert_after integer NOT NULL DEFAULT 3,
  last_success_at    timestamptz,
  last_attempt_at    timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0,
  http_cache         jsonb NOT NULL DEFAULT '{}'::jsonb   -- ETag / Last-Modified
);

CREATE TABLE weather_ingestion_runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id     text NOT NULL REFERENCES weather_providers(id),
  job_id          text,
  correlation_id  text NOT NULL,
  trigger         text NOT NULL CHECK (trigger IN ('schedule','manual','retry','test')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  -- Outcome is deliberately granular: "no events" is NOT the same as "failed".
  status          text NOT NULL DEFAULT 'running' CHECK (status IN (
                    'running','success_with_events','success_no_events','not_modified',
                    'partial','failed','unsupported_format','provider_unavailable')),
  http_status     integer,
  records_retrieved integer NOT NULL DEFAULT 0,
  records_inserted  integer NOT NULL DEFAULT 0,
  records_updated   integer NOT NULL DEFAULT 0,
  records_unchanged integer NOT NULL DEFAULT 0,
  records_rejected  integer NOT NULL DEFAULT 0,
  error_message   text,
  error_detail    jsonb,
  raw_payload_id  uuid
);
CREATE INDEX weather_ingestion_runs_provider_started_idx ON weather_ingestion_runs (provider_id, started_at DESC);

-- Raw responses kept for audit/debug. Retention: see OPERATIONS.md (default 30 days).
CREATE TABLE raw_payloads (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id   text NOT NULL REFERENCES weather_providers(id),
  request_url   text NOT NULL,
  http_status   integer,
  content_type  text,
  sha256        text NOT NULL,
  body          jsonb,
  body_text     text,
  retrieved_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX raw_payloads_retrieved_idx ON raw_payloads (retrieved_at);
ALTER TABLE weather_ingestion_runs
  ADD CONSTRAINT weather_ingestion_runs_raw_fk FOREIGN KEY (raw_payload_id) REFERENCES raw_payloads(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- Weather alerts (one row per provider alert id; revisions kept separately)
-- ---------------------------------------------------------------------------
CREATE TABLE weather_alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id      text NOT NULL REFERENCES weather_providers(id),
  provider_alert_id text NOT NULL,
  country_code     char(2) NOT NULL CHECK (country_code IN ('US','CA')),
  event_type       text NOT NULL,          -- provider's own wording, preserved
  event_category   text NOT NULL,          -- normalized: see src/lib/weather/event-types.ts
  message_type     text,                   -- Alert | Update | Cancel
  status           text NOT NULL,          -- Actual | Exercise | Test ...
  headline         text,
  description      text,
  instruction      text,
  language         text NOT NULL DEFAULT 'en',
  issuing_office   text,
  sender_name      text,
  severity         text,
  urgency          text,
  certainty        text,
  area_desc        text,
  zone_codes       text[] NOT NULL DEFAULT '{}',
  same_codes       text[] NOT NULL DEFAULT '{}',
  vtec             text[] NOT NULL DEFAULT '{}',
  references_ids   text[] NOT NULL DEFAULT '{}',
  sent_at          timestamptz,
  effective_at     timestamptz,
  onset_at         timestamptz,
  expires_at       timestamptz,
  ends_at          timestamptz,
  geom             geometry(MultiPolygon, 4326),
  geom_source      text NOT NULL CHECK (geom_source IN ('provider_polygon','resolved_zones','unresolved')),
  snow_min_in      numeric(5,1),           -- parsed from text where explicit; NULL otherwise
  snow_max_in      numeric(5,1),
  ice_max_in       numeric(5,2),
  parse_notes      jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_url       text,
  content_hash     text NOT NULL,
  is_active        boolean NOT NULL DEFAULT true,  -- false once expired/cancelled/superseded
  superseded_by    uuid REFERENCES weather_alerts(id),
  is_synthetic     boolean NOT NULL DEFAULT false,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  retrieved_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_id, provider_alert_id)
);
CREATE INDEX weather_alerts_geom_gix ON weather_alerts USING gist (geom);
CREATE INDEX weather_alerts_active_idx ON weather_alerts (is_active, expires_at);
CREATE INDEX weather_alerts_zone_codes_gin ON weather_alerts USING gin (zone_codes);

CREATE TABLE weather_alert_revisions (
  id            bigserial PRIMARY KEY,
  alert_id      uuid NOT NULL REFERENCES weather_alerts(id) ON DELETE CASCADE,
  content_hash  text NOT NULL,
  snapshot      jsonb NOT NULL,
  ingestion_run_id uuid REFERENCES weather_ingestion_runs(id) ON DELETE SET NULL,
  recorded_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (alert_id, content_hash)
);

-- ---------------------------------------------------------------------------
-- Storms (consolidated events). Meteorological status != commercial status.
-- ---------------------------------------------------------------------------
CREATE SEQUENCE storm_code_seq;

CREATE TABLE storms (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,     -- WS-2026-0001, stable forever
  season           integer NOT NULL,
  verified_name    text,                     -- set only via storm_name_verifications
  lifecycle_status text NOT NULL DEFAULT 'forecast' CHECK (lifecycle_status IN (
                     'developing','forecast','approaching','active','departing','post_storm','archived')),
  footprint        geometry(MultiPolygon, 4326),
  countries        text[] NOT NULL DEFAULT '{}',
  regions          text[] NOT NULL DEFAULT '{}',
  starts_at        timestamptz,
  ends_at          timestamptz,
  max_snow_in      numeric(5,1),
  max_ice_in       numeric(5,2),
  peak_category    text,
  merged_into      uuid REFERENCES storms(id),
  manual_lock      boolean NOT NULL DEFAULT false,  -- admin override: clustering won't reassign
  is_synthetic     boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX storms_footprint_gix ON storms USING gist (footprint);
CREATE INDEX storms_status_idx ON storms (lifecycle_status);

CREATE TABLE storm_alerts (
  storm_id     uuid NOT NULL REFERENCES storms(id) ON DELETE CASCADE,
  alert_id     uuid NOT NULL REFERENCES weather_alerts(id) ON DELETE CASCADE,
  method       text NOT NULL CHECK (method IN ('auto','manual')),
  reason       jsonb NOT NULL DEFAULT '{}'::jsonb,
  associated_at timestamptz NOT NULL DEFAULT now(),
  detached_at  timestamptz,
  PRIMARY KEY (storm_id, alert_id)
);
-- An alert belongs to at most one storm at a time.
CREATE UNIQUE INDEX storm_alerts_one_active ON storm_alerts (alert_id) WHERE detached_at IS NULL;

CREATE TABLE storm_name_verifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storm_id        uuid NOT NULL REFERENCES storms(id) ON DELETE CASCADE,
  name            text NOT NULL,
  source          text NOT NULL,      -- 'manual', 'weather.com', ...
  source_url      text,
  published_at    timestamptz,
  verified_at     timestamptz NOT NULL DEFAULT now(),
  verified_by     uuid REFERENCES app_users(id),
  status          text NOT NULL CHECK (status IN ('candidate','verified','rejected')),
  notes           text
);

CREATE TABLE storm_forecasts (
  id              bigserial PRIMARY KEY,
  storm_id        uuid NOT NULL REFERENCES storms(id) ON DELETE CASCADE,
  provider_id     text NOT NULL REFERENCES weather_providers(id),
  product         text NOT NULL,
  issued_at       timestamptz NOT NULL,
  valid_from      timestamptz,
  valid_to        timestamptz,
  metric          text NOT NULL,      -- 'snow_accum', 'ice_accum', 'prob_snow_ge_4in', ...
  value_min       numeric,
  value_max       numeric,
  unit_original   text NOT NULL,
  value_in        numeric,            -- normalized to inches where applicable
  geom            geometry(MultiPolygon, 4326),
  retrieved_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE storm_observations (
  id              bigserial PRIMARY KEY,
  storm_id        uuid REFERENCES storms(id) ON DELETE SET NULL,
  provider_id     text NOT NULL REFERENCES weather_providers(id),
  observed_at     timestamptz NOT NULL,
  metric          text NOT NULL,
  value_original  numeric NOT NULL,
  unit_original   text NOT NULL,
  value_in        numeric,
  location        geometry(Point, 4326),
  place_name      text,
  source_url      text,
  retrieved_at    timestamptz NOT NULL DEFAULT now()
);

-- Precomputed intersections (refreshed on storm footprint change, never per page view).
CREATE TABLE storm_geographic_impacts (
  storm_id        uuid NOT NULL REFERENCES storms(id) ON DELETE CASCADE,
  boundary_id     bigint NOT NULL REFERENCES geographic_boundaries(id) ON DELETE CASCADE,
  overlap_ratio   numeric(5,4) NOT NULL CHECK (overlap_ratio BETWEEN 0 AND 1),
  computed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (storm_id, boundary_id)
);

-- ---------------------------------------------------------------------------
-- Opportunities and campaigns
-- ---------------------------------------------------------------------------
CREATE TABLE campaign_opportunities (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storm_id           uuid NOT NULL REFERENCES storms(id),
  brand_id           uuid NOT NULL REFERENCES brands(id),
  market_key         text NOT NULL,          -- stable key for dedupe, e.g. 'cbsa:33340'
  market_name        text NOT NULL,
  phase              text NOT NULL CHECK (phase IN ('pre_storm','during_storm','post_storm')),
  product_focus      text NOT NULL CHECK (product_focus IN ('plow','spreader','both')),
  territory_status   text NOT NULL CHECK (territory_status IN ('verified','validation_required','excluded')),
  score              smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  score_breakdown    jsonb NOT NULL,
  classification     text NOT NULL CHECK (classification IN ('monitor','prepare','standard','high_priority')),
  gates              jsonb NOT NULL,          -- eligibility gates with pass/fail + reason
  recommended_budget_cents integer NOT NULL DEFAULT 0 CHECK (recommended_budget_cents >= 0),
  approved_budget_cents    integer CHECK (approved_budget_cents >= 0),
  recommended_start  timestamptz,
  recommended_end    timestamptz,
  status             text NOT NULL DEFAULT 'monitoring' CHECK (status IN (
                       'monitoring','preparing','pending_validation','pending_approval','approved',
                       'scheduled','active','completed','rejected','cancelled','archived')),
  assigned_to        uuid REFERENCES app_users(id),
  notes              text,
  data_stale         boolean NOT NULL DEFAULT false,
  is_synthetic       boolean NOT NULL DEFAULT false,
  last_evaluated_at  timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (storm_id, brand_id, market_key, phase)
);

CREATE TABLE opportunity_score_revisions (
  id              bigserial PRIMARY KEY,
  opportunity_id  uuid NOT NULL REFERENCES campaign_opportunities(id) ON DELETE CASCADE,
  score           smallint NOT NULL,
  score_breakdown jsonb NOT NULL,
  inputs          jsonb NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE campaigns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id  uuid NOT NULL REFERENCES campaign_opportunities(id),
  platform        text,
  external_ref    text,
  budget_cents    integer NOT NULL CHECK (budget_cents >= 0),
  starts_at       timestamptz,
  ends_at         timestamptz,
  status          text NOT NULL CHECK (status IN ('scheduled','active','completed','cancelled')),
  created_by      uuid REFERENCES app_users(id),
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Notifications: outbox + delivery log with persistent dedupe fingerprints
-- ---------------------------------------------------------------------------
CREATE TABLE notification_preferences (
  user_id      uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  channel      text NOT NULL CHECK (channel IN ('pushover','email','sms')),
  enabled      boolean NOT NULL DEFAULT true,
  min_priority text NOT NULL DEFAULT 'standard',
  quiet_hours  jsonb,
  PRIMARY KEY (user_id, channel)
);

CREATE TABLE notification_outbox (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint     text NOT NULL,            -- sha256(storm|opp|type|state|recipient|channel)
  trigger_type    text NOT NULL,
  channel         text NOT NULL CHECK (channel IN ('pushover','email','sms')),
  recipient       text NOT NULL,
  title           text NOT NULL,
  body            text NOT NULL,
  url             text,
  priority        smallint NOT NULL DEFAULT 0,
  storm_id        uuid REFERENCES storms(id),
  opportunity_id  uuid REFERENCES campaign_opportunities(id),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','suppressed')),
  retry_count     integer NOT NULL DEFAULT 0,
  provider_response jsonb,
  failure_reason  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  UNIQUE (fingerprint)
);
CREATE INDEX notification_outbox_pending_idx ON notification_outbox (status, created_at);

-- ---------------------------------------------------------------------------
-- Settings and audit
-- ---------------------------------------------------------------------------
CREATE TABLE system_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES app_users(id)
);

CREATE TABLE audit_logs (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES app_users(id),
  actor_kind  text NOT NULL CHECK (actor_kind IN ('user','system','worker')),
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text NOT NULL,
  before      jsonb,
  after       jsonb,
  correlation_id text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Provider registry (configuration, not data)
-- ---------------------------------------------------------------------------
INSERT INTO weather_providers (id, name, kind, schedule_cron, freshness_minutes) VALUES
  ('nws_alerts',      'NWS Active Alerts (api.weather.gov)',         'alerts',       '*/30 * * * *', 75),
  ('eccc_alerts',     'ECCC Weather Alerts (MSC GeoMet / Datamart)',  'alerts',       '*/30 * * * *', 75),
  ('wpc_winter',      'NOAA WPC Winter Products',                    'forecast',     '15 */2 * * *', 360),
  ('nws_lsr',         'NWS Local Storm Reports',                     'observations', '0 */3 * * *',  360),
  ('named_storms',    'Named Storm Verification',                    'named_storms', '0 */4 * * *',  720),
  ('manual',          'Manual entry',                                'alerts',       NULL,           525600),
  ('synthetic',       'Synthetic development fixtures',              'alerts',       NULL,           525600);
