import type { Sql } from "postgres";
import { log } from "../log";
import { configuredChannels, meetsPriority, type ChannelConfig, type Message, type Priority } from "./channels";

/**
 * Fan alert_events out to configured channels via notification_outbox, then deliver.
 *
 *  - One outbox row per (event, channel); the unique fingerprint makes retries and
 *    re-runs unable to send twice.
 *  - Events older than MAX_AGE when first seen are not sent (no burst of stale alerts
 *    when a channel is first configured).
 *  - Major/significant storm events over small markets (< SMALL_MARKET residents) are
 *    downgraded to low priority, so remote mountain storms do not push to phones.
 *    Named-storm announcements are never downgraded.
 *  - Synthetic events are never sent.
 *  - If no channel is configured, events wait (until MAX_AGE) rather than being marked sent.
 */
const MAX_AGE_HOURS = 6;
const SMALL_MARKET = 50_000;
const MAX_RETRIES = 5;
const PRIORITY_NUM: Record<Priority, number> = { low: 0, normal: 1, high: 2 };
const NUM_PRIORITY: Priority[] = ["low", "normal", "high"];

export interface DispatchOptions { sql: Sql; channels?: ChannelConfig[]; fetchImpl?: typeof fetch; now?: Date }

export async function dispatchNotifications(opts: DispatchOptions) {
  const channels = opts.channels ?? configuredChannels();
  const fanned = await fanOut(opts.sql, channels);
  const delivered = await deliver(opts.sql, channels, opts.fetchImpl);
  return { status: "ok", channels: channels.map((c) => c.channel), ...fanned, ...delivered };
}

async function fanOut(sql: Sql, channels: ChannelConfig[]) {
  const events = await sql<{ id: string; fingerprint: string; type: string; priority: Priority; title: string; body: string; url: string | null;
    storm_id: string | null; stale: boolean; est_population: number | null; has_pop: boolean }[]>`
    SELECT e.id, e.fingerprint, e.type, e.priority, e.title, e.body, e.url, e.storm_id,
      e.created_at < now() - make_interval(hours => ${MAX_AGE_HOURS}) AS stale,
      s.est_population, EXISTS (SELECT 1 FROM population_points) AS has_pop
    FROM alert_events e LEFT JOIN storms s ON s.id = e.storm_id
    WHERE e.dispatched_at IS NULL AND NOT e.is_synthetic
    ORDER BY e.created_at`;
  let queued = 0, skippedStale = 0;
  for (const e of events) {
    if (e.stale) {
      await sql`UPDATE alert_events SET dispatched_at = now() WHERE id = ${e.id}`;
      skippedStale++;
      continue;
    }
    if (channels.length === 0) continue;
    let priority = e.priority;
    const tierEvent = e.type === "major_storm" || e.type === "storm_upgraded";
    if (tierEvent && e.has_pop && (e.est_population ?? 0) < SMALL_MARKET) priority = "low";
    await sql.begin(async (tx) => {
      for (const c of channels) {
        if (!meetsPriority(priority, c.minPriority)) continue;
        const r = await tx`
          INSERT INTO notification_outbox (fingerprint, trigger_type, channel, recipient, title, body, url, priority, storm_id, event_id)
          VALUES (${`${e.fingerprint}|${c.channel}`}, ${e.type}, ${c.channel}, ${c.label}, ${e.title}, ${e.body}, ${e.url},
                  ${PRIORITY_NUM[priority]}, ${e.storm_id}, ${e.id})
          ON CONFLICT (fingerprint) DO NOTHING RETURNING id`;
        queued += r.length;
      }
      await tx`UPDATE alert_events SET dispatched_at = now() WHERE id = ${e.id}`;
    });
  }
  return { queued, skippedStale };
}

async function deliver(sql: Sql, channels: ChannelConfig[], fetchImpl?: typeof fetch) {
  const byChannel = new Map(channels.map((c) => [c.channel, c]));
  const batch = await sql.begin(async (tx) => {
    const rows = await tx<{ id: string; channel: string; title: string; body: string; url: string | null; priority: number; retry_count: number }[]>`
      SELECT id, channel, title, body, url, priority, retry_count FROM notification_outbox
      WHERE status = 'pending' AND next_attempt_at <= now()
      ORDER BY priority DESC, created_at LIMIT 50 FOR UPDATE SKIP LOCKED`;
    if (rows.length) await tx`UPDATE notification_outbox SET status = 'sending' WHERE id = ANY(${rows.map((r) => r.id)}::uuid[])`;
    return rows;
  });
  let sent = 0, failed = 0, retrying = 0;
  for (const row of batch) {
    const ch = byChannel.get(row.channel as ChannelConfig["channel"]);
    if (!ch) {
      await sql`UPDATE notification_outbox SET status = 'failed', failure_reason = 'Channel no longer configured' WHERE id = ${row.id}`;
      failed++;
      continue;
    }
    const msg: Message = { title: row.title, body: row.body, url: row.url, priority: NUM_PRIORITY[row.priority] ?? "normal" };
    const res = await ch.send(msg, fetchImpl);
    const response = { status: res.status ?? null, detail: res.detail?.slice(0, 300) ?? null };
    if (res.ok) {
      await sql`UPDATE notification_outbox SET status = 'sent', sent_at = now(), provider_response = ${sql.json(response)} WHERE id = ${row.id}`;
      sent++;
    } else if (res.retryable && row.retry_count + 1 < MAX_RETRIES) {
      await sql`UPDATE notification_outbox SET status = 'pending', retry_count = retry_count + 1,
        next_attempt_at = now() + make_interval(mins => ${2 ** (row.retry_count + 1)}),
        provider_response = ${sql.json(response)}, failure_reason = ${res.detail ?? "error"} WHERE id = ${row.id}`;
      retrying++;
    } else {
      await sql`UPDATE notification_outbox SET status = 'failed', retry_count = retry_count + 1,
        provider_response = ${sql.json(response)}, failure_reason = ${res.detail ?? "error"} WHERE id = ${row.id}`;
      failed++;
    }
  }
  if (failed) log.warn({ failed }, "Notification deliveries failed");
  return { sent, failed, retrying };
}

/** Send a test message straight to every configured channel (not recorded as an event). */
export async function sendTestNotifications(channels: ChannelConfig[] = configuredChannels(), fetchImpl?: typeof fetch) {
  const msg: Message = {
    title: "Storm Intelligence test notification",
    body: "If you can read this, this channel works. No weather event triggered it.",
    url: process.env.APP_BASE_URL ? `${process.env.APP_BASE_URL}/notifications` : null,
    priority: "normal",
  };
  return Promise.all(channels.map(async (c) => ({ channel: c.channel, label: c.label, ...(await c.send(msg, fetchImpl)) })));
}
