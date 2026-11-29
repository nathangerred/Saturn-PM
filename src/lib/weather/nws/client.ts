import { fetchWithRetry, type FetchOutcome } from "../../http/fetch-with-retry";
import { NWS_WINTER_EVENTS } from "../event-types";

export const NWS_BASE = "https://api.weather.gov";

/**
 * Active winter alerts. Filtering by event server-side keeps payloads small.
 * /alerts/active is not paginated per NWS docs; if a `pagination.next` link
 * ever appears, the ingestion job follows it (see ingestion/nws-alerts.ts).
 * VERIFY: live behavior pending network access (see DATA_SOURCES.md).
 */
export function activeWinterAlertsUrl(events: string[] = NWS_WINTER_EVENTS): string {
  const q = new URLSearchParams({ status: "actual", event: events.join(",") });
  return `${NWS_BASE}/alerts/active?${q.toString()}`;
}

export async function fetchNws(url: string, userAgent: string, cache: { etag?: string | null; lastModified?: string | null } = {}, fetchImpl?: typeof fetch): Promise<FetchOutcome> {
  return fetchWithRetry(url, {
    headers: { "User-Agent": userAgent, Accept: "application/geo+json" },
    etag: cache.etag,
    lastModified: cache.lastModified,
    fetchImpl,
  });
}
