import { afterAll, beforeEach, expect, it } from "vitest";
import type { Sql } from "postgres";
import { configuredChannels } from "@/lib/notify/channels";
import { dispatchNotifications } from "@/lib/notify/dispatcher";
import { emitEvent } from "@/lib/events";
import { describeDb, freshDb } from "./db";

const env = { NTFY_TOPIC_URL: "https://ntfy.example.invalid/test-topic-xyz", NOTIFY_WEBHOOK_URL: "https://hooks.example.invalid/abc" };

function recorder(status = 200) {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, body: String(init?.body ?? "") });
    return new Response("ok", { status });
  }) as unknown as typeof fetch;
  return Object.assign(f, { calls });
}

describeDb("notification dispatch (PostGIS)", () => {
  let sql: Sql;
  beforeEach(async () => { if (sql) await sql.end(); sql = await freshDb(); });
  afterAll(async () => { await sql?.end(); });

  it("sends a named-storm event to push and webhook once, even if dispatch runs twice", async () => {
    await emitEvent(sql, { fingerprint: "named_storm_announced:2026:Iker", type: "named_storm_announced", priority: "high", title: "Weather Channel named Winter Storm Iker", body: "Midwest." });
    const f = recorder();
    const channels = configuredChannels(env);
    const r1 = await dispatchNotifications({ sql, channels, fetchImpl: f });
    const r2 = await dispatchNotifications({ sql, channels, fetchImpl: f });
    expect(r1).toMatchObject({ queued: 2, sent: 2 });
    expect(r2).toMatchObject({ queued: 0, sent: 0 });
    expect(f.calls.map((c) => c.url).sort()).toEqual([env.NOTIFY_WEBHOOK_URL, env.NTFY_TOPIC_URL].sort());
    const ntfy = f.calls.find((c) => c.url === env.NTFY_TOPIC_URL)!;
    expect(ntfy.headers).toMatchObject({ Title: "Weather Channel named Winter Storm Iker", Priority: "high" });
    const rows = await sql`SELECT recipient FROM notification_outbox`;
    for (const r of rows) expect(r.recipient).not.toContain("test-topic-xyz"); // secrets are masked
  });

  it("normal-priority events skip push by default but go to the webhook", async () => {
    await emitEvent(sql, { fingerprint: "early:1", type: "early_signal", priority: "normal", title: "Early signal", body: "x" });
    const f = recorder();
    await dispatchNotifications({ sql, channels: configuredChannels(env), fetchImpl: f });
    expect(f.calls.map((c) => c.url)).toEqual([env.NOTIFY_WEBHOOK_URL]);
  });

  it("downgrades major-storm events over small markets so they do not push", async () => {
    await sql`INSERT INTO population_points (geoid, population, geom, source) VALUES ('x', 100, ST_SetSRID(ST_MakePoint(0,0),4326), 'test')`;
    const [s] = await sql`INSERT INTO storms (code, season, est_population) VALUES ('WS-2026-0001', 2026, 3000) RETURNING id`;
    await emitEvent(sql, { fingerprint: "tier:1", type: "major_storm", priority: "high", title: "Major storm", body: "16 in", stormId: s.id });
    const f = recorder();
    await dispatchNotifications({ sql, channels: configuredChannels(env), fetchImpl: f });
    expect(f.calls).toEqual([]); // low priority: below push (high) and webhook (normal) minimums
  });

  it("does not send stale backlog or synthetic events, and waits when no channel is configured", async () => {
    await emitEvent(sql, { fingerprint: "old", type: "named_storm_announced", priority: "high", title: "Old", body: "x" });
    await sql`UPDATE alert_events SET created_at = now() - interval '2 days' WHERE fingerprint = 'old'`;
    await emitEvent(sql, { fingerprint: "syn", type: "major_storm", priority: "high", title: "Syn", body: "x", isSynthetic: true });
    await emitEvent(sql, { fingerprint: "new", type: "named_storm_announced", priority: "high", title: "New", body: "x" });
    const none = await dispatchNotifications({ sql, channels: [] });
    expect(none).toMatchObject({ queued: 0, skippedStale: 1 });
    const [pending] = await sql`SELECT dispatched_at FROM alert_events WHERE fingerprint = 'new'`;
    expect(pending.dispatched_at).toBeNull(); // still waiting for a channel
    const f = recorder();
    await dispatchNotifications({ sql, channels: configuredChannels(env), fetchImpl: f });
    expect(f.calls.every((c) => !c.body.includes("Syn"))).toBe(true);
    expect(f.calls.length).toBe(2);
  });

  it("retries provider errors with backoff, then fails after the limit", async () => {
    await emitEvent(sql, { fingerprint: "e", type: "named_storm_announced", priority: "high", title: "T", body: "x" });
    const f = recorder(503);
    await dispatchNotifications({ sql, channels: configuredChannels({ NTFY_TOPIC_URL: env.NTFY_TOPIC_URL }), fetchImpl: f });
    const [row] = await sql`SELECT status, retry_count, next_attempt_at > now() AS later FROM notification_outbox`;
    expect(row).toMatchObject({ status: "pending", retry_count: 1, later: true });
    await sql`UPDATE notification_outbox SET retry_count = 4, next_attempt_at = now()`;
    await dispatchNotifications({ sql, channels: configuredChannels({ NTFY_TOPIC_URL: env.NTFY_TOPIC_URL }), fetchImpl: f });
    const [after] = await sql`SELECT status FROM notification_outbox`;
    expect(after.status).toBe("failed");
  });
});
