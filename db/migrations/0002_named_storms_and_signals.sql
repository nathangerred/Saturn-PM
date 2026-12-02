-- Named storm watcher, early-warning signals and impact tiers.

-- A name seen in Weather Channel headlines. May exist before any NWS alert does
-- (TWC often names storms days ahead), so it is not tied to a storm row.
CREATE TABLE named_storm_sightings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season              integer NOT NULL,
  name                text NOT NULL,
  status              text NOT NULL CHECK (status IN ('candidate','confirmed','rejected')),
  confirmation_reason text,                 -- why it was confirmed (rule) or rejected (who/why)
  regions             text[] NOT NULL DEFAULT '{}',   -- state/province codes mentioned in headlines
  region_terms        text[] NOT NULL DEFAULT '{}',   -- raw region words, e.g. 'Midwest'
  twc_headline_count  integer NOT NULL DEFAULT 0,
  other_headline_count integer NOT NULL DEFAULT 0,
  articles            jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{title,url,publishedAt,source,sourceUrl}]
  first_published_at  timestamptz,
  first_seen_at       timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz NOT NULL DEFAULT now(),
  confirmed_at        timestamptz,
  UNIQUE (season, name)
);

CREATE TABLE named_storm_sighting_storms (
  sighting_id  uuid NOT NULL REFERENCES named_storm_sightings(id) ON DELETE CASCADE,
  storm_id     uuid NOT NULL REFERENCES storms(id) ON DELETE CASCADE,
  method       text NOT NULL CHECK (method IN ('auto','manual')),
  reason       jsonb NOT NULL DEFAULT '{}'::jsonb,
  matched_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sighting_id, storm_id)
);

-- System events that people may need to hear about. The notification
-- dispatcher (Phase 5) fans these out to recipients through notification_outbox.
-- The fingerprint makes emitting idempotent across worker retries.
CREATE TABLE alert_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint   text NOT NULL UNIQUE,
  type          text NOT NULL CHECK (type IN (
                  'named_storm_announced','named_storm_matched','major_storm','storm_upgraded',
                  'early_signal','source_failing','source_recovered')),
  priority      text NOT NULL CHECK (priority IN ('high','normal','low')),
  title         text NOT NULL,
  body          text NOT NULL,
  url           text,
  storm_id      uuid REFERENCES storms(id) ON DELETE SET NULL,
  sighting_id   uuid REFERENCES named_storm_sightings(id) ON DELETE SET NULL,
  is_synthetic  boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);
CREATE INDEX alert_events_created_idx ON alert_events (created_at DESC);

-- Impact tier: how much work the storm makes for snow and ice contractors.
ALTER TABLE storms
  ADD COLUMN impact_tier text CHECK (impact_tier IN ('minor','significant','major')),
  ADD COLUMN impact_reasons text[] NOT NULL DEFAULT '{}';

-- Why an opportunity exists, so named-storm and snowfall triggers are distinguishable.
ALTER TABLE campaign_opportunities
  ADD COLUMN trigger_reasons text[] NOT NULL DEFAULT '{}';

-- Early-warning signals that precede alerts (e.g. NWS Hazardous Weather Outlooks).
CREATE TABLE early_signals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id   text NOT NULL REFERENCES weather_providers(id),
  source_key    text NOT NULL,          -- provider product id
  office        text,                   -- NWS WFO, e.g. MKX
  issued_at     timestamptz NOT NULL,
  valid_days    text,                   -- e.g. 'Days 2-7'
  hazard        text NOT NULL,          -- 'winter_storm', 'heavy_snow', 'ice', ...
  excerpt       text NOT NULL,          -- sentence the signal came from
  regions       text[] NOT NULL DEFAULT '{}',
  source_url    text,
  retrieved_at  timestamptz NOT NULL DEFAULT now(),
  is_active     boolean NOT NULL DEFAULT true,
  UNIQUE (provider_id, source_key, hazard)
);

UPDATE weather_providers
  SET name = 'Named storms (Weather Channel headlines via Google News)',
      schedule_cron = '*/30 * * * *', freshness_minutes = 120
  WHERE id = 'named_storms';

INSERT INTO weather_providers (id, name, kind, schedule_cron, freshness_minutes)
VALUES ('nws_hwo', 'NWS Hazardous Weather Outlooks (early signals)', 'forecast', '20 * * * *', 240)
ON CONFLICT (id) DO NOTHING;
