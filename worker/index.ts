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

export const QUEUES = {
  nwsAlerts: "ingest.nws_alerts",
  consolidate: "storms.consolidate",
  health: "health.check",
  dead: "dead.letter",
} as const;

async function main() {
  const e = env();
  const boss = new PgBoss({ connectionString: e.DATABASE_URL, schema: "pgboss" });
  boss.on("error", (err) => log.error({ err }, "pg-boss error"));
  await boss.start();

  await boss.createQueue(QUEUES.dead);
  const common = { retryLimit: 3, retryDelay: 60, retryBackoff: true, expireInSeconds: 600, deadLetter: QUEUES.dead };
  for (const q of [QUEUES.nwsAlerts, QUEUES.consolidate, QUEUES.health]) {
    await boss.createQueue(q, { ...common, policy: "singleton" });
  }

  // Schedules come from weather_providers so they are configurable without a deploy.
  const [nws] = await sql()<{ schedule_cron: string | null; enabled: boolean }[]>`SELECT schedule_cron, enabled FROM weather_providers WHERE id = 'nws_alerts'`;
  if (nws?.enabled && nws.schedule_cron) await boss.schedule(QUEUES.nwsAlerts, nws.schedule_cron, { trigger: "schedule" });
  else await boss.unschedule(QUEUES.nwsAlerts);
  await boss.schedule(QUEUES.health, "*/30 * * * *", {});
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

  await boss.work(QUEUES.dead, async ([job]) => {
    log.error({ job: { id: job.id, data: job.data } }, "Job moved to dead-letter queue");
  });

  // Run an ingestion immediately on boot so a restart after downtime catches up.
  await boss.send(QUEUES.nwsAlerts, { trigger: "schedule" });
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
