-- Storm-level budget recommendation with rationale (recommendation only; never authorization).
ALTER TABLE storms
  ADD COLUMN est_population integer,              -- area-weighted estimate of residents inside the footprint
  ADD COLUMN footprint_km2 numeric(12,1),
  ADD COLUMN recommended_budget_cents integer CHECK (recommended_budget_cents >= 0),
  ADD COLUMN budget_rationale jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE geographic_boundaries ADD COLUMN population_source text;

-- More delivery channels; recipient stores a masked label, never a secret.
ALTER TABLE notification_outbox DROP CONSTRAINT notification_outbox_channel_check;
ALTER TABLE notification_outbox ADD CONSTRAINT notification_outbox_channel_check
  CHECK (channel IN ('ntfy','pushover','email','webhook','sms'));
ALTER TABLE notification_outbox ADD COLUMN event_id uuid REFERENCES alert_events(id) ON DELETE SET NULL;
ALTER TABLE notification_outbox ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();

INSERT INTO weather_providers (id, name, kind, schedule_cron, freshness_minutes)
VALUES ('notifications', 'Notification delivery', 'notification', '*/2 * * * *', 60)
ON CONFLICT (id) DO NOTHING;
