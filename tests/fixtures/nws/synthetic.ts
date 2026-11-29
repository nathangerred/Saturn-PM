/**
 * SYNTHETIC NWS-format alert features for tests and local development.
 *
 * These are NOT real weather. Shapes follow the documented api.weather.gov
 * GeoJSON alert format; they have NOT yet been compared against a recorded
 * live response (network access was unavailable when written). Replace with
 * recorded fixtures via `pnpm fixtures:record` once access is available.
 *
 * Every headline starts with [SYNTHETIC]; VTEC ETNs are in the 09xx range and
 * ids use the urn:synthetic namespace so nothing can be confused with live data.
 */
const H = 3600_000;
const iso = (t: number) => new Date(t).toISOString();

function rect(w: number, s: number, e: number, n: number) {
  return { type: "Polygon" as const, coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
}

function vtec(office: string, ph: string, sig: string, etn: number, start: number, end: number) {
  const f = (t: number) => new Date(t).toISOString().replace(/[-:]/g, "").slice(2, 13) + "Z";
  return `/O.NEW.${office}.${ph}.${sig}.${String(etn).padStart(4, "0")}.${f(start)}-${f(end)}/`;
}

interface Spec {
  id: string; event: string; office: string; ph: string; sig: string; etn: number;
  startH: number; endH: number; geometry: ReturnType<typeof rect> | null; ugc: string[];
  area: string; description: string; certainty?: string; status?: string; messageType?: string;
  references?: string[];
}

export function syntheticFeature(s: Spec, now: number) {
  const start = now + s.startH * H, end = now + s.endH * H;
  return {
    id: `https://api.weather.gov/alerts/urn:synthetic:${s.id}`,
    type: "Feature",
    geometry: s.geometry,
    properties: {
      "@id": `https://api.weather.gov/alerts/urn:synthetic:${s.id}`,
      "@type": "wx:Alert",
      id: `urn:synthetic:${s.id}`,
      areaDesc: s.area,
      geocode: { SAME: [], UGC: s.ugc },
      affectedZones: s.ugc.map((z) => `https://api.weather.gov/zones/forecast/${z}`),
      references: (s.references ?? []).map((r) => ({ "@id": `https://api.weather.gov/alerts/urn:synthetic:${r}`, identifier: `urn:synthetic:${r}`, sender: "w-nws.webmaster@noaa.gov", sent: iso(now - 6 * H) })),
      sent: iso(now - H), effective: iso(now - H), onset: iso(start), expires: iso(Math.min(end, now + 12 * H)), ends: iso(end),
      status: s.status ?? "Actual", messageType: s.messageType ?? "Alert", category: "Met",
      severity: s.sig === "W" ? "Severe" : "Moderate", certainty: s.certainty ?? (s.sig === "A" ? "Possible" : "Likely"),
      urgency: s.sig === "A" ? "Future" : "Expected",
      event: s.event, sender: "w-nws.webmaster@noaa.gov", senderName: `NWS ${s.office.slice(1)} (SYNTHETIC)`,
      headline: `[SYNTHETIC] ${s.event} issued for test purposes`,
      description: s.description,
      instruction: "[SYNTHETIC] Not a real alert.",
      response: "Prepare",
      parameters: { NWSheadline: [`[SYNTHETIC] ${s.event.toUpperCase()}`], VTEC: [vtec(s.office, s.ph, s.sig, s.etn, start, end)] },
    },
  };
}

export const SYNTHETIC_SPECS: Spec[] = [
  { id: "ws-warning-a", event: "Winter Storm Warning", office: "KMKX", ph: "WS", sig: "W", etn: 901, startH: 30, endH: 54,
    geometry: rect(-89.6, 42.5, -87.8, 43.6), ugc: ["WIZ066", "WIZ071", "WIZ072"], area: "Synthetic County A; Synthetic County B",
    description: "* WHAT...Heavy snow expected. Total snow accumulations between 8 and 12 inches.\n\n* WHERE...Synthetic area.\n\n* WHEN...Synthetic period." },
  { id: "ww-advisory-a", event: "Winter Weather Advisory", office: "KMKX", ph: "WW", sig: "Y", etn: 902, startH: 32, endH: 52,
    geometry: rect(-90.6, 42.5, -89.55, 43.4), ugc: ["WIZ062", "WIZ063"], area: "Synthetic County C",
    description: "* WHAT...Snow expected. Total snow accumulations of 3 to 5 inches." },
  { id: "ws-watch-noshape", event: "Winter Storm Watch", office: "KGRR", ph: "WS", sig: "A", etn: 903, startH: 36, endH: 60,
    geometry: null, ugc: ["MIZ056", "MIZ057"], area: "Synthetic County D",
    description: "* WHAT...Heavy snow possible. Total snow accumulations of 6 to 10 inches possible." },
  { id: "is-warning-b", event: "Ice Storm Warning", office: "KOUN", ph: "IS", sig: "W", etn: 904, startH: 4, endH: 28,
    geometry: rect(-98.2, 35.0, -96.8, 36.0), ugc: ["OKZ025", "OKZ026"], area: "Synthetic County E",
    description: "* WHAT...Significant icing expected. Total ice accumulations of one quarter to one half of an inch." },
  { id: "test-status", event: "Winter Storm Warning", office: "KMKX", ph: "WS", sig: "W", etn: 905, startH: 10, endH: 20,
    geometry: rect(-88, 44, -87.5, 44.5), ugc: ["WIZ052"], area: "Synthetic test", status: "Test",
    description: "Test message." },
];

export function syntheticCollection(now = Date.now(), extra: unknown[] = []) {
  return {
    "@context": ["https://geojson.org/geojson-ld/geojson-context.jsonld"],
    type: "FeatureCollection",
    features: [...SYNTHETIC_SPECS.map((s) => syntheticFeature(s, now)), ...extra],
    title: "SYNTHETIC current watches, warnings, and advisories",
    updated: new Date(now).toISOString(),
  };
}

/** A feature missing required fields, to exercise per-feature rejection. */
export const MALFORMED_FEATURE = { type: "Feature", geometry: null, properties: { id: "urn:synthetic:malformed", status: "Actual" } };
