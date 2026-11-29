import { describe, expect, it } from "vitest";
import { normalizeNwsFeature, officeFromVtec } from "@/lib/weather/nws/normalize";
import { MALFORMED_FEATURE, syntheticCollection } from "../fixtures/nws/synthetic";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const features = syntheticCollection(NOW).features;

describe("normalizeNwsFeature", () => {
  it("normalizes a polygon warning", () => {
    const r = normalizeNwsFeature(features[0]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.alert).toMatchObject({
      providerAlertId: "urn:synthetic:ws-warning-a", eventCategory: "winter_storm", level: "warning",
      issuingOffice: "KMKX", snowMinIn: 8, snowMaxIn: 12, countryCode: "US", zoneCodes: ["WIZ066", "WIZ071", "WIZ072"],
    });
    expect(r.alert.geometry?.type).toBe("MultiPolygon");
    expect(r.alert.onsetAt).toBe(new Date(NOW + 30 * 3600_000).toISOString());
  });
  it("accepts alerts with null geometry", () => {
    const r = normalizeNwsFeature(features[2]);
    expect(r.ok && r.alert.geometry).toBeNull();
  });
  it("rejects malformed features with a reason instead of throwing", () => {
    const r = normalizeNwsFeature(MALFORMED_FEATURE);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.providerAlertId).toBe("urn:synthetic:malformed");
      expect(r.reason).toMatch(/event|messageType/);
    }
  });
  it("produces a stable content hash", () => {
    const a = normalizeNwsFeature(features[0]);
    const b = normalizeNwsFeature(structuredClone(features[0]));
    expect(a.ok && b.ok && a.alert.contentHash === b.alert.contentHash).toBe(true);
  });
  it("changes hash on material change only", () => {
    const f = structuredClone(features[0]) as unknown as { properties: Record<string, unknown> & { description: string } };
    const base = normalizeNwsFeature(f);
    f.properties["@type"] = "changed"; // non-material
    const same = normalizeNwsFeature(f);
    f.properties.description = "Total snow accumulations between 10 and 14 inches.";
    const changed = normalizeNwsFeature(f);
    if (!base.ok || !same.ok || !changed.ok) throw new Error("expected ok");
    expect(same.alert.contentHash).toBe(base.alert.contentHash);
    expect(changed.alert.contentHash).not.toBe(base.alert.contentHash);
  });
  it("reads office from VTEC", () => {
    expect(officeFromVtec(["/O.EXT.KBUF.LE.W.0003.000000T0000Z-241201T1800Z/"])).toBe("KBUF");
    expect(officeFromVtec([])).toBeNull();
  });
});
