/**
 * Storm Intelligence background worker.
 *
 * Long-running Node process (not serverless). Uses pg-boss on the same
 * Postgres database for cron scheduling, retries with backoff, singleton
 * execution, and a dead-letter queue. Monitoring runs whether or not anyone
 * has the dashboard open. Safe to restart at any time: jobs are idempotent and
 * pg-boss persists schedules and pending jobs.
 */
import { PgBoss } from "pg-boss";
import { env, nwsUserAgent } from "../src/lib/env";
import { sql } from "../src/lib/db";
import { log, newCorrelationId } from "../src/lib/log";
import { ingestNwsAlerts } from "../src/lib/ingestion/nws-alerts";
import { consolidateStorms } from "../src/lib/storms/consolidate";
import { checkSourceHealth } from "../src/lib/ingestion/health";
import { watchNamedStorms } from "../src/lib/named-storms/watcher";
import { ingestHwo } from "../src/lib/early-signals/hwo-ingest";
import { dispatchNotifications } from "../src/lib/notify/dispatcher";

export const QUEUES = {
  nwsAlerts: "ingest.nws_alerts",
  consolidate: "storms.consolidate",
  health: "health.check",
  namedStorms: "watch.named_storms",
  hwo: "ingest.nws_hwo",
  notify: "notify.dispatch",
  dead: "dead.letter",
} as const;

async function main() {
  const e = env();
  const boss = new PgBoss({ connectionString: e.DATABASE_URL, schema: "pgboss" });
  boss.on("error", (err) => log.error({ err }, "pg-boss error"));
  await boss.start();

  await boss.createQueue(QUEUES.dead);
  const common = { retryLimit: 3, retryDelay: 60, retryBackoff: true, expireInSeconds: 600, deadLetter: QUEUES.dead };
  for (const q of [QUEUES.nwsAlerts, QUEUES.consolidate, QUEUES.health, QUEUES.namedStorms, QUEUES.hwo, QUEUES.notify]) {
    await boss.createQueue(q, { ...common, policy: "singleton" });
  }

  // Schedules come from weather_providers so they are configurable without a deploy.
  const providerQueues: Record<string, string> = { nws_alerts: QUEUES.nwsAlerts, named_storms: QUEUES.namedStorms, nws_hwo: QUEUES.hwo };
  const provs = await sql()<{ id: string; schedule_cron: string | null; enabled: boolean }[]>`
    SELECT id, schedule_cron, enabled FROM weather_providers WHERE id = ANY(${Object.keys(providerQueues)})`;
  for (const p of provs) {
    const q = providerQueues[p.id];
    if (p.enabled && p.schedule_cron) await boss.schedule(q, p.schedule_cron, { trigger: "schedule" });
    else await boss.unschedule(q);
  }
  await boss.schedule(QUEUES.health, "*/30 * * * *", {});
  await boss.schedule(QUEUES.notify, "*/2 * * * *", {}); // events are also picked up right after each job
  await boss.schedule(QUEUES.consolidate, "5,35 * * * *", {}); // safety net; also triggered after ingestion

  await boss.work<{ trigger?: "schedule" | "manual" | "retry" }>(QUEUES.nwsAlerts, async ([job]) => {
    const correlationId = newCorrelationId();
    const r = await ingestNwsAlerts({ sql: sql(), userAgent: nwsUserAgent(e), trigger: job.data?.trigger ?? "schedule", correlationId, jobId: job.id });
    if (r.counts.inserted + r.counts.updated > 0 || r.status === "success_no_events") {
      await boss.send(QUEUES.consolidate, { correlationId }, { singletonKey: "consolidate" });
    }
    return r;
  });

  await boss.work<{ correlationId?: string }>(QUEUES.consolidate, async ([job]) =>
    consolidateStorms({ sql: sql(), correlationId: job.data?.correlationId ?? newCorrelationId() }));

  await boss.work(QUEUES.health, async () => checkSourceHealth(sql()));
  await boss.work(QUEUES.notify, async () => dispatchNotifications({ sql: sql() }));

  await boss.work<{ trigger?: "schedule" | "manual" | "retry" }>(QUEUES.namedStorms, async ([job]) =>
    watchNamedStorms({ sql: sql(), userAgent: nwsUserAgent(e), correlationId: newCorrelationId(), trigger: job.data?.trigger ?? "schedule", appBaseUrl: e.APP_BASE_URL }));

  await boss.work<{ trigger?: "schedule" | "manual" | "retry" }>(QUEUES.hwo, async ([job]) =>
    ingestHwo({ sql: sql(), userAgent: nwsUserAgent(e), correlationId: newCorrelationId(), trigger: job.data?.trigger ?? "schedule", appBaseUrl: e.APP_BASE_URL }));

  await boss.work(QUEUES.dead, async ([job]) => {
    log.error({ job: { id: job.id, data: job.data } }, "Job moved to dead-letter queue");
  });

  // Run everything once on boot so a restart after downtime catches up.
  for (const q of [QUEUES.nwsAlerts, QUEUES.namedStorms, QUEUES.hwo]) await boss.send(q, { trigger: "schedule" });
  log.info("worker started");

  const shutdown = async () => {
    log.info("worker stopping");
    await boss.stop({ graceful: true, timeout: 30_000 });
    await sql().end();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  log.fatal({ err }, "worker failed to start");
  process.exit(1);
});
