/**
 * Storm impact tier: how much work a storm makes for snow and ice contractors.
 *
 *   major        8"+ representative snow, 0.25"+ ice, or a Blizzard / Ice Storm Warning
 *   significant  4"+ snow, 0.1"+ ice, or a Winter Storm / Lake Effect Snow Warning
 *   minor        everything else (the 1-3" events; no alert)
 *
 * Snow amounts are the representative (non-mountain) values from alert text, so
 * "20 inches above 9000 feet" does not make a storm major. Thresholds are
 * configurable. Not yet adjusted for local snowfall norms (needs climatology data).
 */
export type ImpactTier = "minor" | "significant" | "major";

export interface ImpactConfig {
  major: { snowIn: number; iceIn: number; events: string[] };
  significant: { snowIn: number; iceIn: number; events: string[] };
}

export const DEFAULT_IMPACT: ImpactConfig = {
  major: { snowIn: 8, iceIn: 0.25, events: ["Blizzard Warning", "Ice Storm Warning"] },
  significant: { snowIn: 4, iceIn: 0.1, events: ["Winter Storm Warning", "Lake Effect Snow Warning"] },
};

export function impactTier(
  i: { maxSnowIn: number | null; maxIceIn: number | null; events: string[] },
  c: ImpactConfig = DEFAULT_IMPACT,
): { tier: ImpactTier; reasons: string[] } {
  for (const tier of ["major", "significant"] as const) {
    const t = c[tier];
    const reasons: string[] = [];
    if (i.maxSnowIn != null && i.maxSnowIn >= t.snowIn) reasons.push(`${i.maxSnowIn}" snow forecast`);
    if (i.maxIceIn != null && i.maxIceIn >= t.iceIn) reasons.push(`${i.maxIceIn}" ice forecast`);
    for (const e of t.events) if (i.events.includes(e)) reasons.push(e);
    if (reasons.length) return { tier, reasons };
  }
  return { tier: "minor", reasons: [] };
}

export const TIER_RANK: Record<ImpactTier, number> = { minor: 0, significant: 1, major: 2 };
