/**
 * Run one job once and exit. Used by scheduled runners that are not a long-lived
 * worker (e.g. GitHub Actions cron for the free MVP), and for manual runs.
 *
 *   pnpm job nws-alerts | named-storms | hwo | consolidate | health | all
 *
 * Exit code is non-zero if any job ends failed/unavailable, so the scheduler shows it.
 */
import postgres from "postgres";
import { ingestNwsAlerts } from "../src/lib/ingestion/nws-alerts";
import { consolidateStorms } from "../src/lib/storms/consolidate";
import { watchNamedStorms } from "../src/lib/named-storms/watcher";
import { ingestHwo } from "../src/lib/early-signals/hwo-ingest";
import { checkSourceHealth } from "../src/lib/ingestion/health";
import { newCorrelationId } from "../src/lib/log";
import { dispatchNotifications, sendTestNotifications } from "../src/lib/notify/dispatcher";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const contact = process.env.NWS_CONTACT_EMAIL;
const ua = `${process.env.NWS_USER_AGENT_APP ?? "StormIntelligence/0.1"}${contact ? ` (${contact})` : ""}`;
const appBaseUrl = process.env.APP_BASE_URL ?? "";
const sql = postgres(url, { onnotice: () => {}, max: 6, connection: { TimeZone: "UTC" } });
const BAD = new Set(["failed", "provider_unavailable", "unsupported_format"]);

const JOBS: Record<string, () => Promise<{ status?: string }>> = {
  "nws-alerts": () => ingestNwsAlerts({ sql, userAgent: ua, correlationId: newCorrelationId(), trigger: "schedule" }),
  "named-storms": () => watchNamedStorms({ sql, userAgent: ua, correlationId: newCorrelationId(), trigger: "schedule", appBaseUrl }),
  hwo: () => ingestHwo({ sql, userAgent: ua, correlationId: newCorrelationId(), trigger: "schedule", appBaseUrl }),
  consolidate: async () => ({ status: "ok", ...(await consolidateStorms({ sql, correlationId: newCorrelationId() })) }),
  health: async () => ({ status: "ok", sources: await checkSourceHealth(sql) }),
  notify: () => dispatchNotifications({ sql }),
  "notify-test": async () => {
    const results = await sendTestNotifications();
    if (!results.length) return { status: "failed", error: "No channel configured (see .env.example: NTFY_TOPIC_URL, PUSHOVER_*, RESEND_*, NOTIFY_WEBHOOK_URL)" };
    return { status: results.every((r) => r.ok) ? "ok" : "failed", results: results.map((r) => ({ channel: r.channel, label: r.label, ok: r.ok, status: r.status })) };
  },
};

async function main() {
  const arg = process.argv[2];
  const names = arg === "all" ? ["nws-alerts", "named-storms", "hwo", "consolidate", "health", "notify"] : [arg];
  let failed = false;
  for (const n of names) {
    const job = JOBS[n];
    if (!job) throw new Error(`Unknown job "${n}". Choose: ${Object.keys(JOBS).join(", ")}, all`);
    const t = Date.now();
    const r = await job();
    console.log(`${n}: ${JSON.stringify(r)} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
    if (r.status && BAD.has(r.status)) failed = true;
  }
  if (failed) process.exitCode = 1;
}
main().then(() => sql.end()).catch(async (e) => { console.error(e); await sql.end(); process.exit(1); });
