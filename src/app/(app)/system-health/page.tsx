import { Badge, Card, CardHeader, PageHeader, td, th, type Tone } from "@/components/ui";
import { getCurrentUser, hasRole } from "@/lib/auth";
import { sql } from "@/lib/db";
import { fmtRelative, fmtTime } from "@/lib/format";
import { IMPLEMENTED_PROVIDERS as IMPLEMENTED, getSourceHealth, type SourceState } from "@/lib/ingestion/health";
import { getNotificationChannelsStatus, getRecentRuns, getReferenceGeography, getUnresolvedAlertCount } from "@/lib/queries";
import { TestNotifyButton } from "./test-notify-button";
import { MANUAL_JOBS } from "@/lib/jobs";
import { RunButton } from "./run-button";

export const dynamic = "force-dynamic";

const STATE: Record<SourceState, { tone: Tone; label: string }> = {
  healthy: { tone: "ok", label: "Healthy" },
  stale: { tone: "warn", label: "Stale" },
  failing: { tone: "bad", label: "Failing" },
  never_run: { tone: "neutral", label: "Not yet run" },
  disabled: { tone: "neutral", label: "Disabled" },
};
const RUN_TONE: Record<string, Tone> = {
  success_with_events: "ok", success_no_events: "ok", not_modified: "ok", partial: "warn",
  failed: "bad", provider_unavailable: "bad", unsupported_format: "bad", running: "info",
};
const RUN_LABEL: Record<string, string> = {
  success_with_events: "Success · events", success_no_events: "Success · no events", not_modified: "Not modified",
  partial: "Partial", failed: "Failed", provider_unavailable: "Provider unavailable", unsupported_format: "Unsupported format", running: "Running",
};

export default async function SystemHealthPage() {
  const [health, user] = await Promise.all([getSourceHealth(sql()), getCurrentUser()]);
  const [runs, geo, unresolved] = await Promise.all([getRecentRuns("nws_alerts"), getReferenceGeography(), getUnresolvedAlertCount()]);
  const nwsZones = geo.find((g) => g.kind === "nws_forecast_zone");
  const notify = await getNotificationChannelsStatus();
  const isAdmin = hasRole(user, "admin");
  return (
    <div className="space-y-4">
      <PageHeader title="System Health" sub="Weather and notification sources. A source that has not succeeded recently is never treated as “no storms.”" />
      <Card>
        <CardHeader title="Data sources" />
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b border-border"><tr>
              {["Source", "Status", "Last success", "Last attempt", "Freshness limit", "Last result", "Retrieved", "Schedule (UTC)", ""].map((h) => <th key={h} className={th}>{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-border">
              {health.map((h) => (
                <tr key={h.id}>
                  <td className={td}><div className="font-medium">{h.name}</div><div className="text-xs text-muted">{h.kind}</div></td>
                  <td className={td}>
                    {!IMPLEMENTED.has(h.id) ? <Badge>Not implemented</Badge>
                      : !h.lastSuccessAt && h.lastAttemptAt ? <Badge tone="bad">No data yet</Badge>
                      : <Badge tone={STATE[h.state].tone}>{STATE[h.state].label}</Badge>}
                    {h.consecutiveFailures > 0 && <div className="mt-1 text-xs text-bad">{h.consecutiveFailures} consecutive failure(s)</div>}
                  </td>
                  <td className={`${td} tabular`}>{fmtRelative(h.lastSuccessAt)}<div className="text-xs text-muted">{fmtTime(h.lastSuccessAt)}</div></td>
                  <td className={`${td} tabular`}>{fmtRelative(h.lastAttemptAt)}</td>
                  <td className={`${td} tabular`}>{h.freshnessMinutes} min</td>
                  <td className={td}>{h.lastStatus ? <Badge tone={RUN_TONE[h.lastStatus]}>{RUN_LABEL[h.lastStatus]}</Badge> : "–"}
                    {h.lastError && <div className="mt-1 max-w-56 truncate text-xs text-muted" title={h.lastError}>{h.lastError}</div>}</td>
                  <td className={`${td} tabular`}>{h.lastRetrieved ?? "–"}</td>
                  <td className={`${td} whitespace-nowrap font-mono text-xs`}>{h.scheduleCron ?? "manual"}</td>
                  <td className={td}>{h.id in MANUAL_JOBS && <RunButton providerId={h.id} disabled={!isAdmin} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader title="NWS ingestion history" meta="most recent 20" />
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b border-border"><tr>
              {["Started", "Trigger", "Result", "HTTP", "Retrieved", "New", "Updated", "Unchanged", "Rejected", "Duration", "Error"].map((h) => <th key={h} className={th}>{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-border">
              {runs.length === 0 && <tr><td className={`${td} text-muted`} colSpan={11}>No runs yet. Start the worker (<code>pnpm worker</code>) or use Run now.</td></tr>}
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className={`${td} tabular`}>{fmtTime(r.started_at)}</td>
                  <td className={td}>{r.trigger}</td>
                  <td className={td}><Badge tone={RUN_TONE[r.status]}>{RUN_LABEL[r.status] ?? r.status}</Badge></td>
                  <td className={`${td} tabular`}>{r.http_status ?? "–"}</td>
                  {[r.records_retrieved, r.records_inserted, r.records_updated, r.records_unchanged, r.records_rejected].map((n, i) => <td key={i} className={`${td} tabular`}>{n}</td>)}
                  <td className={`${td} tabular`}>{r.finished_at ? `${((r.finished_at.getTime() - r.started_at.getTime()) / 1000).toFixed(1)}s` : "–"}</td>
                  <td className={`${td} max-w-72 truncate text-xs text-muted`} title={r.error_message ?? ""}>{r.error_message ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader title="Reference geography" meta="needed to map zone-based alerts" />
        {!nwsZones && <div className="border-b border-border px-4 py-2 text-xs text-bad">NWS zones are not loaded. Most alerts will have no map geometry. Run <code>pnpm geo:nws-zones</code>.</div>}
        {unresolved > 0 && <div className="border-b border-border px-4 py-2 text-xs text-warn">{unresolved} active alert(s) reference zones not in the loaded boundary set.</div>}
        <table className="w-full text-[13px]">
          <thead className="border-b border-border"><tr>{["Dataset", "Codes", "Source", "Loaded"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-border">
            {geo.length === 0 && <tr><td className={`${td} text-muted`} colSpan={4}>No boundaries loaded.</td></tr>}
            {geo.map((g) => (
              <tr key={g.kind}>
                <td className={td}>{g.kind.replace(/_/g, " ")}</td>
                <td className={`${td} tabular`}>{g.codes.toLocaleString()}</td>
                <td className={td}>{g.source}</td>
                <td className={`${td} tabular`}>{fmtTime(g.loaded_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card>
        <CardHeader title="Notification channels" meta="configured server-side; secrets never shown" action={<TestNotifyButton disabled={!isAdmin || notify.channels.length === 0} />} />
        {notify.channels.length === 0 ? (
          <div className="px-4 py-3 text-[13px] text-muted">No channel configured. Alerts are recorded in Notification History and will send once a channel is set (NTFY_TOPIC_URL, PUSHOVER_*, RESEND_*, NOTIFY_WEBHOOK_URL).</div>
        ) : (
          <table className="w-full text-[13px]">
            <thead className="border-b border-border"><tr>{["Channel", "Destination", "Sends", "Last 7 days"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">
              {notify.channels.map((c) => (
                <tr key={c.channel}>
                  <td className={td}>{c.channel}</td>
                  <td className={td}>{c.label}</td>
                  <td className={td}>{c.minPriority === "high" ? "High priority only" : c.minPriority === "normal" ? "Normal and high" : "Everything"}</td>
                  <td className={`${td} text-xs`}>{notify.recent.filter((r) => r.channel === c.channel).map((r) => `${r.n} ${r.status}`).join(", ") || "none"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
