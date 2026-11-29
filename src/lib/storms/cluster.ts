/**
 * Deterministic storm consolidation.
 *
 * Alerts are linked when their impact windows overlap (with tolerance) AND either
 *   (a) they share a VTEC event key (office.phenomenon.significance.ETN), or
 *   (b) they are geographically adjacent (caller-provided predicate; PostGIS in prod).
 * Linked components become storms. Existing storm ids are preserved:
 *   - one existing storm in a component -> keep it
 *   - several -> the oldest survives, others are merged into it (unless locked)
 *   - one storm spread across components -> largest share keeps the id (split)
 * Alerts attached to a manually locked storm are never reassigned.
 */
export interface ClusterAlert {
  id: string;
  start: number; // epoch ms
  end: number;   // epoch ms
  vtecKeys: string[];
  stormId: string | null;
}
export interface ExistingStorm { id: string; createdAt: number; locked: boolean }

export interface ClusterOptions {
  timeToleranceMs: number;
}
export const DEFAULT_CLUSTER_OPTIONS: ClusterOptions = { timeToleranceMs: 12 * 3600_000 };

export interface ClusterResult {
  /** alertId -> existing storm id, or "new:<n>" for a storm to create */
  assignment: Map<string, string>;
  newStormKeys: string[];
  merges: { from: string; into: string }[];
  splits: { from: string; newKey: string }[];
}

/** VTEC: /O.NEW.KMKX.WS.W.0004.241210T0600Z-241211T0000Z/ -> KMKX.WS.W.0004 */
export function vtecEventKey(vtec: string): string | null {
  const m = vtec.match(/^\/[OTEX]\.[A-Z]{3}\.([A-Z]{4})\.([A-Z]{2})\.([A-Z])\.(\d{4})\./);
  return m ? `${m[1]}.${m[2]}.${m[3]}.${m[4]}` : null;
}

class UnionFind {
  private p = new Map<string, string>();
  find(x: string): string {
    if (!this.p.has(x)) this.p.set(x, x);
    let r = x;
    while (this.p.get(r)! !== r) r = this.p.get(r)!;
    this.p.set(x, r);
    return r;
  }
  union(a: string, b: string) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.p.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
}

export function clusterAlerts(
  alerts: ClusterAlert[],
  storms: ExistingStorm[],
  isNear: (a: string, b: string) => boolean,
  opts: ClusterOptions = DEFAULT_CLUSTER_OPTIONS,
): ClusterResult {
  const stormById = new Map(storms.map((s) => [s.id, s]));
  const locked = alerts.filter((a) => a.stormId && stormById.get(a.stormId)?.locked);
  const free = alerts.filter((a) => !(a.stormId && stormById.get(a.stormId)?.locked));

  const uf = new UnionFind();
  free.forEach((a) => uf.find(a.id));
  const overlaps = (a: ClusterAlert, b: ClusterAlert) =>
    a.start <= b.end + opts.timeToleranceMs && b.start <= a.end + opts.timeToleranceMs;

  for (let i = 0; i < free.length; i++) {
    for (let j = i + 1; j < free.length; j++) {
      const a = free[i], b = free[j];
      if (!overlaps(a, b)) continue;
      const sharedVtec = a.vtecKeys.some((k) => b.vtecKeys.includes(k));
      if (sharedVtec || isNear(a.id, b.id)) uf.union(a.id, b.id);
    }
  }

  const components = new Map<string, ClusterAlert[]>();
  for (const a of free) {
    const r = uf.find(a.id);
    components.set(r, [...(components.get(r) ?? []), a]);
  }
  // Deterministic order: by earliest start, then id.
  const ordered = [...components.values()].sort(
    (x, y) => Math.min(...x.map((a) => a.start)) - Math.min(...y.map((a) => a.start)) || x[0].id.localeCompare(y[0].id),
  );

  const assignment = new Map<string, string>();
  const merges: ClusterResult["merges"] = [];
  const splits: ClusterResult["splits"] = [];
  const newStormKeys: string[] = [];

  // Pass 1: decide which component gets each existing storm (largest share wins).
  const shares: { comp: number; stormId: string; n: number }[] = [];
  ordered.forEach((comp, ci) => {
    const counts = new Map<string, number>();
    comp.forEach((a) => a.stormId && counts.set(a.stormId, (counts.get(a.stormId) ?? 0) + 1));
    counts.forEach((n, stormId) => shares.push({ comp: ci, stormId, n }));
  });
  const owner = new Map<string, number>();
  shares.sort((a, b) => b.n - a.n || a.comp - b.comp).forEach((s) => {
    if (!owner.has(s.stormId)) owner.set(s.stormId, s.comp);
  });

  ordered.forEach((comp, ci) => {
    const owned = [...owner.entries()].filter(([, c]) => c === ci).map(([id]) => id)
      .sort((a, b) => (stormById.get(a)?.createdAt ?? 0) - (stormById.get(b)?.createdAt ?? 0) || a.localeCompare(b));
    let target: string;
    if (owned.length === 0) {
      target = `new:${newStormKeys.length}`;
      newStormKeys.push(target);
      const prior = comp.find((a) => a.stormId)?.stormId;
      if (prior) splits.push({ from: prior, newKey: target });
    } else {
      target = owned[0];
      owned.slice(1).forEach((from) => merges.push({ from, into: target }));
    }
    comp.forEach((a) => assignment.set(a.id, target));
  });

  locked.forEach((a) => assignment.set(a.id, a.stormId!));
  return { assignment, newStormKeys, merges, splits };
}

export type Lifecycle = "developing" | "forecast" | "approaching" | "active" | "departing" | "post_storm" | "archived";

/** Meteorological lifecycle from the storm's impact window. Separate from opportunity status. */
export function stormLifecycle(start: number, end: number, now: number, onlyWatches: boolean, postStormDays = 5): Lifecycle {
  const h = 3600_000;
  if (now < start) {
    const lead = start - now;
    if (lead > 72 * h) return onlyWatches ? "developing" : "forecast";
    if (lead > 36 * h) return "forecast";
    return "approaching";
  }
  if (now <= end) return end - now <= 6 * h ? "departing" : "active";
  if (now - end <= postStormDays * 24 * h) return "post_storm";
  return "archived";
}

/** Winter season year: July-June, labelled by the starting year (2026 = 2026-27). */
export function seasonYear(d: Date): number {
  return d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
}

export function stormCode(season: number, seq: number): string {
  return `WS-${season}-${String(seq).padStart(4, "0")}`;
}
