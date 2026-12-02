import "server-only";
import { PgBoss } from "pg-boss";
import { env } from "./env";

/** Send-only pg-boss client for the web app: never supervises, schedules or migrates. */
let boss: PgBoss | null = null;
async function client() {
  if (!boss) {
    boss = new PgBoss({ connectionString: env().DATABASE_URL, schema: "pgboss", supervise: false, schedule: false, migrate: false });
    await boss.start();
  }
  return boss;
}

export const MANUAL_JOBS = { nws_alerts: "ingest.nws_alerts", named_storms: "watch.named_storms", nws_hwo: "ingest.nws_hwo" } as const;

export async function enqueueManual(providerId: keyof typeof MANUAL_JOBS) {
  const b = await client();
  return b.send(MANUAL_JOBS[providerId], { trigger: "manual" });
}
