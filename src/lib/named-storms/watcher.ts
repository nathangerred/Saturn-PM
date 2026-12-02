import type { Sql } from "postgres";
import { log } from "../log";
import { emitEvent } from "../events";
import { finishRun, startRun, type RunCounts } from "../ingestion/runs";
import { seasonYear } from "../storms/cluster";
import { confirmCandidate, extractMentions, summarize, type CandidateSummary, type Headline } from "./extract";
import { fetchGoogleNews, GOOGLE_NEWS_QUERIES, parseGoogleNewsRss } from "./google-news";

const PROVIDER = "named_storms";
const LOCK_KEY = 7_210_200;

export interface WatchOptions {
  sql: Sql;
  userAgent: string;
  correlationId: string;
  trigger?: "schedule" | "manual" | "retry" | "test";
  fetchImpl?: typeof fetch;
  appBaseUrl?: string;
  now?: Date;
}

/** Season name list configured by an admin (system_settings 'twc_season_names' = { "2026": ["Name", ...] }). */
async function seasonNames(sql: Sql, season: number): Promise<Set<string>> {
  const [row] = await sql<{ value: Record<string, string[]> }[]>`SELECT value FROM system_settings WHERE key = 'twc_season_names'`;
  return new Set(row?.value?.[String(season)] ?? []);
}

export async function watchNamedStorms(opts: WatchOptions) {
  const { sql } = opts;
  const counts: RunCounts = { retrieved: 0, inserted: 0, updated: 0, unchanged: 0, rejected: 0 };
  const reserved = await sql.reserve();
  try {
    const [{ locked }] = await reserved<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(${LOCK_KEY}) AS locked`;
    if (!locked) return { status: "skipped" as const, counts };
    try { return await run(opts, counts); } finally { await reserved`SELECT pg_advisory_unlock(${LOCK_KEY})`; }
  } finally { reserved.release(); }
}

async function run(opts: WatchOptions, counts: RunCounts) {
  const { sql, correlationId } = opts;
  const now = opts.now ?? new Date();
  const lg = log.child({ provider: PROVIDER, correlationId });
  const runId = await startRun(sql, PROVIDER, opts.trigger ?? "schedule", correlationId);

  // The TWC feed is required; the corroborating feed is optional.
  const headlines: Headline[] = [];
  let partial = false;
  for (const [key, query] of Object.entries(GOOGLE_NEWS_QUERIES)) {
    const res = await fetchGoogleNews(query, opts.userAgent, opts.fetchImpl);
    if (res.kind !== "ok") {
      if (key === "twc") {
        const status = res.kind === "network_error" || (res.kind === "http_error" && (res.status >= 500 || res.status === 429)) ? "provider_unavailable" : "failed";
        await finishRun(sql, runId, PROVIDER, status, counts, { error: res.kind === "network_error" ? res.error : `HTTP ${"status" in res ? res.status : "?"}` });
        return { status, counts };
      }
      partial = true;
      continue;
    }
    const parsed = parseGoogleNewsRss(res.text);
    if (!parsed.ok) {
      if (key === "twc") {
        await finishRun(sql, runId, PROVIDER, "unsupported_format", counts, { error: parsed.reason });
        return { status: "unsupported_format", counts };
      }
      partial = true;
      continue;
    }
    counts.retrieved += parsed.headlines.length;
    counts.rejected += parsed.rejected;
    headlines.push(...parsed.headlines);
  }

  const candidates = summarize(extractMentions(headlines));
  const announced: string[] = [];
  for (const c of candidates) {
    const r = await upsertSighting(sql, c, now, opts.appBaseUrl);
    counts[r.result]++;
    if (r.newlyConfirmed) announced.push(c.name);
  }
  const matched = await matchSightingsToStorms(sql, correlationId, opts.appBaseUrl, now);
  if (matched > 0) await (await import("../storms/consolidate")).refreshBudgets(sql);

  const status = partial ? "partial" : candidates.length ? "success_with_events" : "success_no_events";
  await finishRun(sql, runId, PROVIDER, status, counts);
  lg.info({ status, candidates: candidates.length, announced, matched, ...counts }, "Named storm watch complete");
  return { status, counts, candidates: candidates.map((c) => c.name), announced, matched };
}

async function upsertSighting(sql: Sql, c: CandidateSummary, now: Date, appBaseUrl = "") {
  const season = seasonYear(c.firstPublishedAt ? new Date(c.firstPublishedAt) : now);
  const articles = [...c.twcHeadlines, ...c.otherHeadlines].map((h) => ({ ...h, isTwc: c.twcHeadlines.includes(h) }));
  type Article = Headline & { isTwc: boolean };
  const [existing] = await sql<{ id: string; status: string; articles: Article[]; regions: string[]; region_terms: string[] }[]>`
    SELECT id, status, articles, regions, region_terms FROM named_storm_sightings WHERE season = ${season} AND name = ${c.name}`;

  const merged: Article[] = existing
    ? [...new Map([...existing.articles, ...articles].map((a) => [a.url, a])).values()]
    : articles;
  const twcCount = merged.filter((a) => a.isTwc).length;
  const regions = [...new Set([...(existing?.regions ?? []), ...c.regions])].sort();
  const terms = [...new Set([...(existing?.region_terms ?? []), ...c.regionTerms])].sort();
  const seasonList = await seasonNames(sql, season);
  const decision = confirmCandidate({ ...c, twcHeadlines: merged.filter((a) => a.isTwc) }, seasonList);

  if (existing?.status === "rejected") return { result: "unchanged" as const, newlyConfirmed: false };
  const newStatus = existing?.status === "confirmed" || decision.confirmed ? "confirmed" : "candidate";
  const newlyConfirmed = newStatus === "confirmed" && existing?.status !== "confirmed";
  const changed = !existing || merged.length !== existing.articles.length || newlyConfirmed || regions.length !== existing.regions.length;

  const [row] = await sql<{ id: string }[]>`
    INSERT INTO named_storm_sightings (season, name, status, confirmation_reason, regions, region_terms, twc_headline_count,
      other_headline_count, articles, first_published_at, confirmed_at)
    VALUES (${season}, ${c.name}, ${newStatus}, ${decision.reason}, ${regions}, ${terms}, ${twcCount},
      ${merged.length - twcCount}, ${sql.json(merged as never)}, ${c.firstPublishedAt}, ${newStatus === "confirmed" ? now : null})
    ON CONFLICT (season, name) DO UPDATE SET
      status = EXCLUDED.status,
      confirmation_reason = CASE WHEN named_storm_sightings.status = 'confirmed' THEN named_storm_sightings.confirmation_reason ELSE EXCLUDED.confirmation_reason END,
      regions = EXCLUDED.regions, region_terms = EXCLUDED.region_terms, twc_headline_count = EXCLUDED.twc_headline_count,
      other_headline_count = EXCLUDED.other_headline_count, articles = EXCLUDED.articles,
      first_published_at = LEAST(named_storm_sightings.first_published_at, EXCLUDED.first_published_at),
      confirmed_at = COALESCE(named_storm_sightings.confirmed_at, EXCLUDED.confirmed_at),
      last_seen_at = now()
    RETURNING id`;

  if (newlyConfirmed) {
    const where = terms.length ? terms.map((t) => t.replace(/\b\w/g, (ch) => ch.toUpperCase())).join(", ") : "region not stated in headlines";
    const lead = merged.find((a) => a.isTwc);
    await emitEvent(sql, {
      fingerprint: `named_storm_announced:${season}:${c.name}`,
      type: "named_storm_announced", priority: "high",
      title: `Weather Channel named Winter Storm ${c.name}`,
      body: `${where}. ${lead ? `Headline: "${lead.title}"` : ""}`.trim(),
      url: `${appBaseUrl}/storms?named=${encodeURIComponent(c.name)}`,
      sightingId: row.id,
    });
  }
  return { result: !existing ? ("inserted" as const) : changed ? ("updated" as const) : ("unchanged" as const), newlyConfirmed };
}

/**
 * Attach confirmed names to NWS-based storms by region and timing. A named system
 * often spans several of our storms (we cluster at ~100 km), so the name can apply
 * to more than one. A storm that already carries a different verified name is left
 * alone and reported as a conflict.
 */
export async function matchSightingsToStorms(sql: Sql, correlationId: string, appBaseUrl = "", now = new Date()) {
  const season = seasonYear(now);
  const candidates = await sql<{ sighting_id: string; name: string; storm_id: string; code: string; verified_name: string | null; overlap: string[]; first_url: string | null; first_published_at: Date | null }[]>`
    SELECT n.id AS sighting_id, n.name, s.id AS storm_id, s.code, s.verified_name,
      ARRAY(SELECT UNNEST(s.regions) INTERSECT SELECT UNNEST(n.regions)) AS overlap,
      (SELECT a->>'url' FROM jsonb_array_elements(n.articles) a WHERE (a->>'isTwc')::boolean ORDER BY a->>'publishedAt' LIMIT 1) AS first_url,
      n.first_published_at
    FROM named_storm_sightings n
    JOIN storms s ON s.merged_into IS NULL AND NOT s.is_synthetic AND s.lifecycle_status <> 'archived'
      AND s.regions && n.regions
      AND s.starts_at IS NOT NULL
      AND s.starts_at <= COALESCE(n.first_published_at, n.first_seen_at) + interval '7 days'
      AND COALESCE(s.ends_at, s.starts_at) >= COALESCE(n.first_published_at, n.first_seen_at) - interval '1 day'
    WHERE n.status = 'confirmed' AND n.season IN (${season}, ${season - 1})
      AND NOT EXISTS (SELECT 1 FROM named_storm_sighting_storms x WHERE x.sighting_id = n.id AND x.storm_id = s.id)`;

  let matched = 0;
  for (const c of candidates) {
    if (c.verified_name && c.verified_name !== c.name) {
      log.warn({ storm: c.code, existing: c.verified_name, candidate: c.name }, "Storm already has a different verified name; not overwriting");
      continue;
    }
    await sql.begin(async (tx) => {
      await tx`INSERT INTO named_storm_sighting_storms (sighting_id, storm_id, method, reason)
        VALUES (${c.sighting_id}, ${c.storm_id}, 'auto', ${tx.json({ overlap: c.overlap, correlationId })}) ON CONFLICT DO NOTHING`;
      if (!c.verified_name) {
        await tx`UPDATE storms SET verified_name = ${c.name}, updated_at = now() WHERE id = ${c.storm_id}`;
        await tx`INSERT INTO storm_name_verifications (storm_id, name, source, source_url, published_at, status, notes)
          VALUES (${c.storm_id}, ${c.name}, 'weather.com headline (via Google News)', ${c.first_url}, ${c.first_published_at},
                  'verified', ${`Auto-applied: confirmed Weather Channel name; region overlap ${c.overlap.join(", ")}`})`;
        await tx`INSERT INTO audit_logs (actor_kind, action, entity_type, entity_id, after, correlation_id)
          VALUES ('worker', 'storm.named', 'storm', ${c.storm_id}, ${tx.json({ name: c.name, overlap: c.overlap })}, ${correlationId})`;
      }
    });
    await emitEvent(sql, {
      fingerprint: `named_storm_matched:${c.sighting_id}:${c.storm_id}`,
      type: "named_storm_matched", priority: "normal",
      title: `Winter Storm ${c.name} linked to ${c.code}`,
      body: `Matched on ${c.overlap.join(", ")} and timing.`,
      url: `${appBaseUrl}/storms/${c.storm_id}`, stormId: c.storm_id, sightingId: c.sighting_id,
    });
    matched++;
  }
  return matched;
}
