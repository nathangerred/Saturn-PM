import { z } from "zod";

/**
 * Schema for api.weather.gov /alerts responses (GeoJSON, CAP-derived).
 * Deliberately tolerant: unknown keys pass through, optional fields are nullable,
 * because a schema that rejects a whole feed on one new field would be a
 * reliability failure. Individual features are validated separately so one bad
 * feature is rejected without discarding the rest.
 */
const nullableStr = z.string().nullable().optional();

export const NwsAlertPropertiesSchema = z
  .object({
    id: z.string(),
    areaDesc: nullableStr,
    geocode: z
      .object({ SAME: z.array(z.string()).optional(), UGC: z.array(z.string()).optional() })
      .partial()
      .nullable()
      .optional(),
    affectedZones: z.array(z.string()).nullable().optional(),
    references: z
      .array(
        z.object({
          "@id": z.string().optional(),
          identifier: z.string(),
          sender: z.string().optional(),
          sent: z.string().optional(),
        }),
      )
      .nullable()
      .optional(),
    sent: nullableStr,
    effective: nullableStr,
    onset: nullableStr,
    expires: nullableStr,
    ends: nullableStr,
    status: z.string(),
    messageType: z.string(),
    category: nullableStr,
    severity: nullableStr,
    certainty: nullableStr,
    urgency: nullableStr,
    event: z.string(),
    sender: nullableStr,
    senderName: nullableStr,
    headline: nullableStr,
    description: nullableStr,
    instruction: nullableStr,
    response: nullableStr,
    parameters: z.record(z.string(), z.array(z.string())).nullable().optional(),
  })
  .passthrough();

const Position = z.array(z.number()).min(2);
export const NwsGeometrySchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("Polygon"), coordinates: z.array(z.array(Position)) }),
    z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(z.array(Position))) }),
  ])
  .nullable();

export const NwsAlertFeatureSchema = z.object({
  id: z.string().optional(),
  type: z.literal("Feature"),
  geometry: NwsGeometrySchema,
  properties: NwsAlertPropertiesSchema,
});

/** Envelope only; features are validated one by one. */
export const NwsAlertCollectionSchema = z
  .object({
    type: z.literal("FeatureCollection"),
    features: z.array(z.unknown()),
    title: z.string().optional(),
    updated: z.string().optional(),
    pagination: z.object({ next: z.string() }).partial().optional(),
  })
  .passthrough();

export type NwsAlertFeature = z.infer<typeof NwsAlertFeatureSchema>;
