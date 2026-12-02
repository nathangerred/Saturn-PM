import "server-only";
import { sql } from "./db";
import { env } from "./env";
import { getSourceHealth } from "./ingestion/health";

/** Synthetic records appear only when explicitly enabled, and are always labelled. */
const showSynthetic = () => env().ALLOW_SYNTHETIC_DATA;

export interface StormRow {
  id: string; code: string; verified_name: string | null; lifecycle_status: string; regions: string[];
  countries: string[]; starts_at: Date | null; ends_at: Date | null; max_snow_in: string | null; max_ice_in: string | null;
  updated_at: Date; is_synthetic: boolean; alert_count: number; top_event: string | null; has_footprint: boolean;
  impact_tier: "minor" | "significant" | "major" | null; impact_reasons: string[];
  est_population: number | null; footprint_km2: string | null; recommended_budget_cents: number | null;
  budget_rationale: { factor: string; text: string }[];
}

export async function getActiveStorms(): Promise<StormRow[]> {
  const syn = showSynthetic();
  return sql()<StormRow[]>`
    SELECT s.id, s.code, s.verified_name, s.lifecycle_status, s.regions, s.countries, s.starts_at, s.ends_at,
      s.max_snow_in, s.max_ice_in, s.updated_at, s.is_synthetic, s.footprint IS NOT NULL AS has_footprint,
      s.impact_tier, s.impact_reasons, s.est_population, s.footprint_km2, s.recommended_budget_cents, s.budget_rationale,
      COUNT(sa.alert_id)::int AS alert_count,
      (ARRAY_AGG(a.event_type ORDER BY CASE WHEN a.event_type ILIKE '%warning%' THEN 0 WHEN a.event_type ILIKE '%watch%' THEN 1 ELSE 2 END))[1] AS top_event
    FROM storms s
    LEFT JOIN storm_alerts sa ON sa.storm_id = s.id AND sa.detached_at IS NULL
    LEFT JOIN weather_alerts a ON a.id = sa.alert_id
    WHERE s.merged_into IS NULL AND s.lifecycle_status NOT IN ('archived') AND (${syn} OR NOT s.is_synthetic)
    GROUP BY s.id
    ORDER BY (s.verified_name IS NOT NULL) DESC, CASE s.impact_tier WHEN 'major' THEN 0 WHEN 'significant' THEN 1 ELSE 2 END,
      s.starts_at NULLS LAST, s.code`;
}

export async function getStorm(id: string) {
  const syn = showSynthetic();
  const [storm] = await sql()<(StormRow & { season: number; manual_lock: boolean; created_at: Date; name_source_url: string | null; name_source: string | null })[]>`
    SELECT s.*, s.footprint IS NOT NULL AS has_footprint, 0 AS alert_count, NULL AS top_event,
      (SELECT v.source_url FROM storm_name_verifications v WHERE v.storm_id = s.id AND v.status = 'verified' ORDER BY v.verified_at DESC LIMIT 1) AS name_source_url,
      (SELECT v.source FROM storm_name_verifications v WHERE v.storm_id = s.id AND v.status = 'verified' ORDER BY v.verified_at DESC LIMIT 1) AS name_source
    FROM storms s WHERE s.id = ${id} AND (${syn} OR NOT s.is_synthetic)`;
  if (!storm) return null;
  const alerts = await sql()<{
    id: string; event_type: string; headline: string | null; area_desc: string | null; issuing_office: string | null;
    onset_at: Date | null; ends_at: Date | null; expires_at: Date | null; sent_at: Date | null; snow_min_in: string | null;
    snow_max_in: string | null; ice_max_in: string | null; certainty: string | null; is_active: boolean; geom_source: string;
    source_url: string | null; provider_id: string; retrieved_at: Date; parse_notes: { accumulationMatches?: { kind: string; text: string }[]; elevationDependent?: boolean; snowHighElevationMaxIn?: number | null; locationVaries?: boolean };
  }[]>`
    SELECT a.id, a.event_type, a.headline, a.area_desc, a.issuing_office, a.onset_at, a.ends_at, a.expires_at, a.sent_at,
      a.snow_min_in, a.snow_max_in, a.ice_max_in, a.certainty, a.is_active, a.geom_source, a.source_url, a.provider_id,
      a.retrieved_at, a.parse_notes
    FROM storm_alerts sa JOIN weather_alerts a ON a.id = sa.alert_id
    WHERE sa.storm_id = ${id} AND sa.detached_at IS NULL ORDER BY a.onset_at NULLS LAST`;
  const revisions = await sql()<{ recorded_at: Date; event_type: string; content_hash: string; snow_max_in: number | null }[]>`
    SELECT r.recorded_at, a.event_type, r.content_hash, (r.snapshot->>'snowMaxIn')::numeric AS snow_max_in
    FROM weather_alert_revisions r JOIN storm_alerts sa ON sa.alert_id = r.alert_id AND sa.storm_id = ${id}
    JOIN weather_alerts a ON a.id = r.alert_id ORDER BY r.recorded_at DESC LIMIT 50`;
  const timeline = await sql()<{ created_at: Date; action: string; after: unknown }[]>`
    SELECT created_at, action, after FROM audit_logs WHERE entity_type = 'storm' AND entity_id = ${id} ORDER BY created_at DESC LIMIT 50`;
  return { storm, alerts, revisions, timeline };
}

export async function getOverviewKpis() {
  const syn = showSynthetic();
  const [k] = await sql()<{ active_storms: number; active_alerts: number; unresolved_geom: number }[]>`
    SELECT
      (SELECT COUNT(*)::int FROM storms WHERE merged_into IS NULL AND lifecycle_status IN ('developing','forecast','approaching','active','departing') AND (${syn} OR NOT is_synthetic)) AS active_storms,
      (SELECT COUNT(*)::int FROM weather_alerts WHERE is_active AND (${syn} OR NOT is_synthetic)) AS active_alerts,
      (SELECT COUNT(*)::int FROM weather_alerts WHERE is_active AND geom IS NULL AND (${syn} OR NOT is_synthetic)) AS unresolved_geom`;
  const health = await getSourceHealth(sql());
  return { ...k, health };
}

export async function getRecentActivity(limit = 15) {
  return sql()<{ at: Date; kind: string; label: string; detail: string | null; tone: string }[]>`
    (SELECT r.started_at AS at, 'ingestion' AS kind, p.name AS label,
       r.status || ' · ' || r.records_retrieved || ' retrieved, ' || r.records_inserted || ' new, ' || r.records_updated || ' updated' AS detail,
       CASE WHEN r.status IN ('failed','provider_unavailable','unsupported_format') THEN 'bad' WHEN r.status = 'partial' THEN 'warn' ELSE 'ok' END AS tone
     FROM weather_ingestion_runs r JOIN weather_providers p ON p.id = r.provider_id
     WHERE r.provider_id <> 'synthetic' OR ${showSynthetic()}
     ORDER BY r.started_at DESC LIMIT ${limit})
    UNION ALL
    (SELECT l.created_at, 'audit', l.action, l.entity_type || ' ' || COALESCE(s.code, l.entity_id),
       CASE WHEN l.action LIKE '%failing%' THEN 'bad' ELSE 'info' END
     FROM audit_logs l LEFT JOIN storms s ON l.entity_type = 'storm' AND s.id::text = l.entity_id
     WHERE (s.id IS NULL OR NOT s.is_synthetic OR ${showSynthetic()})
     ORDER BY l.created_at DESC LIMIT ${limit})
    ORDER BY at DESC LIMIT ${limit}`;
}

export async function getRecentRuns(providerId: string, limit = 20) {
  return sql()<{ id: string; started_at: Date; finished_at: Date | null; status: string; trigger: string; http_status: number | null;
    records_retrieved: number; records_inserted: number; records_updated: number; records_unchanged: number; records_rejected: number; error_message: string | null }[]>`
    SELECT id, started_at, finished_at, status, trigger, http_status, records_retrieved, records_inserted, records_updated,
      records_unchanged, records_rejected, error_message
    FROM weather_ingestion_runs WHERE provider_id = ${providerId} ORDER BY started_at DESC LIMIT ${limit}`;
}

/** GeoJSON layers for the map. Geometry simplified server-side for payload size. */
export async function getMapLayers(stormId?: string) {
  const syn = showSynthetic();
  const [alerts] = await sql()<{ fc: GeoJSON.FeatureCollection }[]>`
    SELECT json_build_object('type','FeatureCollection','features', COALESCE(json_agg(json_build_object(
      'type','Feature','id', a.id,
      'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(a.geom, 0.005), 4)::json,
      'properties', json_build_object('id', a.id, 'event', a.event_type, 'category', a.event_category,
         'level', CASE WHEN a.event_type ILIKE '%warning%' THEN 'warning' WHEN a.event_type ILIKE '%watch%' THEN 'watch' ELSE 'advisory' END,
         'headline', a.headline, 'area', a.area_desc, 'snowMax', a.snow_max_in, 'iceMax', a.ice_max_in,
         'onset', a.onset_at, 'ends', COALESCE(a.ends_at, a.expires_at), 'synthetic', a.is_synthetic,
         'stormId', sa.storm_id, 'retrievedAt', a.retrieved_at, 'geomSource', a.geom_source))), '[]'::json)) AS fc
    FROM weather_alerts a LEFT JOIN storm_alerts sa ON sa.alert_id = a.id AND sa.detached_at IS NULL
    WHERE a.is_active AND a.geom IS NOT NULL AND (${syn} OR NOT a.is_synthetic)
      AND (${stormId ?? null}::uuid IS NULL OR sa.storm_id = ${stormId ?? null}::uuid)`;
  const [signals] = await sql()<{ fc: GeoJSON.FeatureCollection }[]>`
    SELECT json_build_object('type','FeatureCollection','features', COALESCE(json_agg(json_build_object(
      'type','Feature','id', e.id,
      'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(e.geom, 0.01), 4)::json,
      'properties', json_build_object('id', e.id, 'office', e.office, 'hazard', e.hazard, 'days', e.valid_days,
        'excerpt', e.excerpt, 'issued', e.issued_at))), '[]'::json)) AS fc
    FROM early_signals e WHERE e.is_active AND e.geom IS NOT NULL AND ${stormId ?? null}::uuid IS NULL`;
  const [storms] = await sql()<{ fc: GeoJSON.FeatureCollection }[]>`
    SELECT json_build_object('type','FeatureCollection','features', COALESCE(json_agg(json_build_object(
      'type','Feature','id', s.id,
      'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(s.footprint, 0.01), 4)::json,
      'properties', json_build_object('id', s.id, 'code', s.code, 'name', s.verified_name, 'status', s.lifecycle_status, 'synthetic', s.is_synthetic))), '[]'::json)) AS fc
    FROM storms s WHERE s.footprint IS NOT NULL AND s.merged_into IS NULL AND s.lifecycle_status <> 'archived'
      AND (${syn} OR NOT s.is_synthetic) AND (${stormId ?? null}::uuid IS NULL OR s.id = ${stormId ?? null}::uuid)`;
  const [dealers] = await sql()<{ fc: GeoJSON.FeatureCollection }[]>`
    SELECT json_build_object('type','FeatureCollection','features', COALESCE(json_agg(json_build_object(
      'type','Feature','id', d.id, 'geometry', ST_AsGeoJSON(d.location, 5)::json,
      'properties', json_build_object('id', d.id, 'name', d.name, 'city', d.city, 'synthetic', d.is_synthetic,
        'brands', (SELECT string_agg(b.name, ' / ' ORDER BY b.name) FROM dealer_brands db JOIN brands b ON b.id = db.brand_id WHERE db.dealer_id = d.id)))), '[]'::json)) AS fc
    FROM dealers d WHERE d.active AND d.location IS NOT NULL AND (${syn} OR NOT d.is_synthetic)`;
  return { alerts: alerts.fc, storms: storms.fc, dealers: dealers.fc, signals: signals.fc, generatedAt: new Date().toISOString() };
}

export async function getBrands() {
  return sql()<{ id: string; name: string; slug: string; client: string; dealer_count: number; territory_count: number }[]>`
    SELECT b.id, b.name, b.slug, c.name AS client,
      (SELECT COUNT(*)::int FROM dealer_brands db JOIN dealers d ON d.id = db.dealer_id WHERE db.brand_id = b.id AND (${showSynthetic()} OR NOT d.is_synthetic)) AS dealer_count,
      (SELECT COUNT(*)::int FROM territory_brands tb WHERE tb.brand_id = b.id) AS territory_count
    FROM brands b JOIN clients c ON c.id = b.client_id ORDER BY b.name`;
}

export async function getDealers() {
  return sql()<{ id: string; external_id: string | null; name: string; city: string | null; region_code: string | null;
    country_code: string | null; brands: string | null; market_priority: number | null; service_radius_km: string | null;
    geocode_source: string | null; is_synthetic: boolean }[]>`
    SELECT d.id, d.external_id, d.name, d.city, d.region_code, d.country_code, d.market_priority, d.service_radius_km,
      d.geocode_source, d.is_synthetic,
      (SELECT string_agg(b.name, ' / ' ORDER BY b.name) FROM dealer_brands db JOIN brands b ON b.id = db.brand_id WHERE db.dealer_id = d.id) AS brands
    FROM dealers d WHERE ${showSynthetic()} OR NOT d.is_synthetic ORDER BY d.name`;
}

export async function getReferenceGeography() {
  return sql()<{ kind: string; codes: number; source: string; loaded_at: Date }[]>`
    SELECT kind, COUNT(*)::int AS codes, MIN(source) AS source, MAX(loaded_at) AS loaded_at
    FROM geographic_boundaries GROUP BY kind ORDER BY kind`;
}

export async function getUnresolvedAlertCount() {
  const [r] = await sql()<{ n: number }[]>`SELECT COUNT(*)::int n FROM weather_alerts WHERE is_active AND geom IS NULL AND (${showSynthetic()} OR NOT is_synthetic)`;
  return r.n;
}

export interface SightingRow {
  id: string; name: string; status: "candidate" | "confirmed" | "rejected"; confirmation_reason: string | null;
  regions: string[]; region_terms: string[]; twc_headline_count: number; other_headline_count: number;
  first_published_at: Date | null; last_seen_at: Date; confirmed_at: Date | null;
  articles: { title: string; url: string; publishedAt: string | null; isTwc: boolean }[];
  storms: { id: string; code: string }[];
}

export async function getNamedStormSightings(limit = 10): Promise<SightingRow[]> {
  return sql()<SightingRow[]>`
    SELECT n.id, n.name, n.status, n.confirmation_reason, n.regions, n.region_terms, n.twc_headline_count,
      n.other_headline_count, n.first_published_at, n.last_seen_at, n.confirmed_at, n.articles,
      COALESCE((SELECT json_agg(json_build_object('id', s.id, 'code', s.code) ORDER BY s.code)
        FROM named_storm_sighting_storms x JOIN storms s ON s.id = x.storm_id WHERE x.sighting_id = n.id), '[]'::json) AS storms
    FROM named_storm_sightings n
    WHERE n.status <> 'rejected' AND n.last_seen_at > now() - interval '21 days'
    ORDER BY (n.status = 'confirmed') DESC, n.first_published_at DESC NULLS LAST LIMIT ${limit}`;
}

export async function getEarlySignals(limit = 12) {
  return sql()<{ id: string; office: string | null; hazard: string; valid_days: string | null; excerpt: string; regions: string[]; issued_at: Date; source_url: string | null }[]>`
    SELECT id, office, hazard, valid_days, excerpt, regions, issued_at, source_url FROM early_signals
    WHERE is_active
    ORDER BY CASE hazard WHEN 'blizzard' THEN 0 WHEN 'winter_storm' THEN 1 WHEN 'ice' THEN 2 ELSE 3 END, issued_at DESC
    LIMIT ${limit}`;
}

export async function getAlertEvents(limit = 50) {
  return sql()<{ id: string; type: string; priority: string; title: string; body: string; url: string | null; created_at: Date; dispatched_at: Date | null; is_synthetic: boolean }[]>`
    SELECT id, type, priority, title, body, url, created_at, dispatched_at, is_synthetic FROM alert_events
    WHERE ${showSynthetic()} OR NOT is_synthetic
    ORDER BY created_at DESC LIMIT ${limit}`;
}

export async function getSeasonNames(season: number): Promise<string[]> {
  const [row] = await sql()<{ value: Record<string, string[]> }[]>`SELECT value FROM system_settings WHERE key = 'twc_season_names'`;
  return row?.value?.[String(season)] ?? [];
}

export async function getNotificationChannelsStatus() {
  const { configuredChannels } = await import("./notify/channels");
  const channels = configuredChannels().map((c) => ({ channel: c.channel, label: c.label, minPriority: c.minPriority }));
  const recent = await sql()<{ channel: string; status: string; n: number; last: Date | null }[]>`
    SELECT channel, status, COUNT(*)::int n, MAX(COALESCE(sent_at, created_at)) last FROM notification_outbox
    WHERE created_at > now() - interval '7 days' GROUP BY 1, 2`;
  return { channels, recent };
}
