-- Early signals carry the zones their outlook covers, so they can be mapped and matched to territories.
ALTER TABLE early_signals
  ADD COLUMN zone_codes text[] NOT NULL DEFAULT '{}',
  ADD COLUMN geom geometry(MultiPolygon, 4326);
CREATE INDEX early_signals_geom_gix ON early_signals USING gist (geom);
CREATE INDEX early_signals_active_idx ON early_signals (is_active, issued_at DESC);
