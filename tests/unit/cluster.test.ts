import { describe, expect, it } from "vitest";
import { clusterAlerts, seasonYear, stormCode, stormLifecycle, vtecEventKey, type ClusterAlert } from "@/lib/storms/cluster";

const H = 3600_000;
const a = (id: string, start: number, end: number, extra: Partial<ClusterAlert> = {}): ClusterAlert =>
  ({ id, start: start * H, end: end * H, vtecKeys: [], stormId: null, ...extra });
const nearPairs = (pairs: [string, string][]) => {
  const s = new Set(pairs.flatMap(([x, y]) => [`${x}|${y}`, `${y}|${x}`]));
  return (x: string, y: string) => s.has(`${x}|${y}`);
};

describe("clusterAlerts", () => {
  it("groups adjacent, time-overlapping alerts into one new storm", () => {
    const r = clusterAlerts([a("1", 0, 24), a("2", 2, 26), a("3", 4, 20)], [], nearPairs([["1", "2"], ["2", "3"]]));
    expect(r.newStormKeys).toHaveLength(1);
    expect(new Set(r.assignment.values()).size).toBe(1);
  });
  it("keeps geographically distinct storms apart", () => {
    const r = clusterAlerts([a("1", 0, 24), a("2", 0, 24)], [], nearPairs([]));
    expect(r.newStormKeys).toHaveLength(2);
  });
  it("keeps adjacent but time-disjoint events apart", () => {
    const r = clusterAlerts([a("1", 0, 10), a("2", 40, 50)], [], nearPairs([["1", "2"]]));
    expect(r.newStormKeys).toHaveLength(2);
  });
  it("links by shared VTEC event key even without adjacency", () => {
    const r = clusterAlerts([a("1", 0, 24, { vtecKeys: ["KMKX.WS.W.0004"] }), a("2", 0, 24, { vtecKeys: ["KMKX.WS.W.0004"] })], [], nearPairs([]));
    expect(r.newStormKeys).toHaveLength(1);
  });
  it("preserves an existing storm id (stable identifiers)", () => {
    const r = clusterAlerts([a("1", 0, 24, { stormId: "S1" }), a("2", 0, 24)], [{ id: "S1", createdAt: 0, locked: false }], nearPairs([["1", "2"]]));
    expect(r.newStormKeys).toHaveLength(0);
    expect(r.assignment.get("2")).toBe("S1");
  });
  it("merges two storms that become connected, oldest survives", () => {
    const r = clusterAlerts(
      [a("1", 0, 24, { stormId: "S_new" }), a("2", 0, 24, { stormId: "S_old" }), a("3", 0, 24)],
      [{ id: "S_new", createdAt: 100, locked: false }, { id: "S_old", createdAt: 1, locked: false }],
      nearPairs([["1", "3"], ["3", "2"]]),
    );
    expect(r.merges).toEqual([{ from: "S_new", into: "S_old" }]);
    expect(new Set(r.assignment.values())).toEqual(new Set(["S_old"]));
  });
  it("splits a storm whose alerts separate; larger share keeps the id", () => {
    const r = clusterAlerts(
      [a("1", 0, 24, { stormId: "S" }), a("2", 0, 24, { stormId: "S" }), a("3", 0, 24, { stormId: "S" })],
      [{ id: "S", createdAt: 0, locked: false }],
      nearPairs([["1", "2"]]),
    );
    expect(r.assignment.get("1")).toBe("S");
    expect(r.assignment.get("3")).toMatch(/^new:/);
    expect(r.splits).toHaveLength(1);
  });
  it("never reassigns alerts of a manually locked storm", () => {
    const r = clusterAlerts(
      [a("1", 0, 24, { stormId: "L" }), a("2", 0, 24, { stormId: "S" })],
      [{ id: "L", createdAt: 0, locked: true }, { id: "S", createdAt: 5, locked: false }],
      nearPairs([["1", "2"]]),
    );
    expect(r.assignment.get("1")).toBe("L");
    expect(r.assignment.get("2")).toBe("S");
    expect(r.merges).toHaveLength(0);
  });
  it("is deterministic regardless of input order", () => {
    const alerts = [a("1", 0, 24), a("2", 0, 24), a("3", 30, 40), a("4", 30, 40)];
    const near = nearPairs([["1", "2"], ["3", "4"]]);
    const r1 = clusterAlerts(alerts, [], near);
    const r2 = clusterAlerts([...alerts].reverse(), [], near);
    expect([...r1.assignment.entries()].sort()).toEqual([...r2.assignment.entries()].sort());
  });
});

describe("storm helpers", () => {
  it("parses VTEC event keys", () => {
    expect(vtecEventKey("/O.NEW.KMKX.WS.W.0004.241210T0600Z-241211T0000Z/")).toBe("KMKX.WS.W.0004");
    expect(vtecEventKey("garbage")).toBeNull();
  });
  it("computes lifecycle", () => {
    expect(stormLifecycle(100 * H, 120 * H, 0, true)).toBe("developing");
    expect(stormLifecycle(50 * H, 70 * H, 0, false)).toBe("forecast");
    expect(stormLifecycle(20 * H, 40 * H, 0, false)).toBe("approaching");
    expect(stormLifecycle(0, 40 * H, 10 * H, false)).toBe("active");
    expect(stormLifecycle(0, 40 * H, 36 * H, false)).toBe("departing");
    expect(stormLifecycle(0, 40 * H, 60 * H, false)).toBe("post_storm");
    expect(stormLifecycle(0, 40 * H, 40 * H + 6 * 24 * H, false)).toBe("archived");
  });
  it("labels seasons July-June and formats codes", () => {
    expect(seasonYear(new Date("2026-11-29T00:00:00Z"))).toBe(2026);
    expect(seasonYear(new Date("2027-02-01T00:00:00Z"))).toBe(2026);
    expect(stormCode(2026, 1)).toBe("WS-2026-0001");
  });
});
