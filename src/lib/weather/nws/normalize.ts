import { createHash } from "node:crypto";
import type { MultiPolygon } from "geojson";
import { classifyNwsEvent, type AlertLevel, type EventCategory } from "../event-types";
import { parseAccumulations } from "../accumulation-parser";
import { NwsAlertFeatureSchema } from "./schema";

/** Provider-neutral alert record. ECCC adapters produce the same shape. */
export interface NormalizedAlert {
  providerId: string;
  providerAlertId: string;
  countryCode: "US" | "CA";
  eventType: string;
  eventCategory: EventCategory;
  level: AlertLevel;
  messageType: string | null;
  status: string;
  headline: string | null;
  description: string | null;
  instruction: string | null;
  language: string;
  issuingOffice: string | null;
  senderName: string | null;
  severity: string | null;
  urgency: string | null;
  certainty: string | null;
  areaDesc: string | null;
  zoneCodes: string[];
  sameCodes: string[];
  vtec: string[];
  referencesIds: string[];
  sentAt: string | null;
  effectiveAt: string | null;
  onsetAt: string | null;
  expiresAt: string | null;
  endsAt: string | null;
  geometry: MultiPolygon | null;
  snowMinIn: number | null;
  snowMaxIn: number | null;
  iceMaxIn: number | null;
  parseNotes: Record<string, unknown>;
  sourceUrl: string | null;
  contentHash: string;
}

export type NormalizeResult =
  | { ok: true; alert: NormalizedAlert }
  | { ok: false; reason: string; providerAlertId?: string };

function iso(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** VTEC office is the 4-letter id after the action code, e.g. /O.NEW.KMKX.WS.W.0004.../ */
export function officeFromVtec(vtec: string[]): string | null {
  for (const v of vtec) {
    const m = v.match(/^\/[OTEX]\.[A-Z]{3}\.([A-Z]{4})\./);
    if (m) return m[1];
  }
  return null;
}

export function normalizeNwsFeature(raw: unknown): NormalizeResult {
  const parsed = NwsAlertFeatureSchema.safeParse(raw);
  if (!parsed.success) {
    const id = (raw as { properties?: { id?: string } })?.properties?.id;
    return { ok: false, reason: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), providerAlertId: id };
  }
  const { properties: p, geometry } = parsed.data;
  const { category, level } = classifyNwsEvent(p.event);
  const vtec = p.parameters?.VTEC ?? [];
  const acc = parseAccumulations(p.description, p.parameters?.NWSheadline?.join(" "));

  let geom: MultiPolygon | null = null;
  if (geometry?.type === "Polygon") geom = { type: "MultiPolygon", coordinates: [geometry.coordinates] };
  else if (geometry?.type === "MultiPolygon") geom = { type: "MultiPolygon", coordinates: geometry.coordinates };

  // Hash only fields that represent a material change, so unchanged
  // re-deliveries don't create new revisions.
  const material = {
    event: p.event, messageType: p.messageType, status: p.status, headline: p.headline,
    description: p.description, instruction: p.instruction, severity: p.severity,
    urgency: p.urgency, certainty: p.certainty, onset: p.onset, expires: p.expires, ends: p.ends,
    ugc: p.geocode?.UGC ?? [], geometry: geom,
  };
  const contentHash = createHash("sha256").update(JSON.stringify(material)).digest("hex");

  return {
    ok: true,
    alert: {
      providerId: "nws_alerts",
      providerAlertId: p.id,
      countryCode: "US",
      eventType: p.event,
      eventCategory: category,
      level,
      messageType: p.messageType ?? null,
      status: p.status,
      headline: p.headline ?? null,
      description: p.description ?? null,
      instruction: p.instruction ?? null,
      language: "en",
      issuingOffice: officeFromVtec(vtec),
      senderName: p.senderName ?? null,
      severity: p.severity ?? null,
      urgency: p.urgency ?? null,
      certainty: p.certainty ?? null,
      areaDesc: p.areaDesc ?? null,
      zoneCodes: p.geocode?.UGC ?? [],
      sameCodes: p.geocode?.SAME ?? [],
      vtec,
      referencesIds: (p.references ?? []).map((r) => r.identifier),
      sentAt: iso(p.sent),
      effectiveAt: iso(p.effective),
      onsetAt: iso(p.onset),
      expiresAt: iso(p.expires),
      endsAt: iso(p.ends),
      geometry: geom,
      snowMinIn: acc.snowMinIn,
      snowMaxIn: acc.snowMaxIn,
      iceMaxIn: acc.iceMaxIn,
      parseNotes: { accumulationMatches: acc.matches, elevationDependent: acc.elevationDependent, snowHighElevationMaxIn: acc.snowHighElevationMaxIn, locationVaries: acc.locationVaries },
      sourceUrl: parsed.data.id ?? null,
      contentHash,
    },
  };
}
