import Link from "next/link";
import { OverviewMapPanel, type StormListItem } from "@/components/overview-map-panel";
import { Badge, Card, CardHeader, Empty, Kpi, th } from "@/components/ui";
import { fmtRelative, fmtUsd } from "@/lib/format";
import { IMPLEMENTED_PROVIDERS } from "@/lib/ingestion/health";
import { getActiveStorms, getEarlySignals, getMapLayers, getNamedStormSightings, getOverviewKpis, getRecentActivity } from "@/lib/queries";
import { EarlyWarningPanel } from "@/components/early-warning";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const [kpis, storms, map, activity, sightings, signals] = await Promise.all([
    getOverviewKpis(), getActiveStorms(), getMapLayers(), getRecentActivity(10), getNamedStormSightings(6), getEarlySignals(12),
  ]);
  const majors = storms.filter((s) => s.impact_tier === "major" || s.impact_tier === "significant");
  const namedHealth = kpis.health.find((h) => h.id === "named_storms");
  const enabled = kpis.health.filter((h) => h.enabled && IMPLEMENTED_PROVIDERS.has(h.id));
  const healthy = enabled.filter((h) => h.state === "healthy").length;
  const nws = kpis.health.find((h) => h.id === "nws_alerts");
  const list: StormListItem[] = storms.map((s) => ({
    id: s.id, code: s.code, name: s.verified_name, status: s.lifecycle_status, regions: s.regions,
    startsAt: s.starts_at?.toISOString() ?? null, endsAt: s.ends_at?.toISOString() ?? null, snowMax: s.max_snow_in,
    iceMax: s.max_ice_in, updatedAt: s.updated_at.toISOString(), synthetic: s.is_synthetic, alertCount: s.alert_count,
    topEvent: s.top_event, hasFootprint: s.has_footprint, tier: s.impact_tier,
  }));

  return (
    <div className="space-y-4">
      {list.some((s) => s.synthetic) && (
        <div className="rounded-md border border-[color-mix(in_srgb,var(--synthetic)_40%,transparent)] bg-[color-mix(in_srgb,var(--synthetic)_8%,transparent)] px-3 py-2 text-xs text-synthetic">
          Synthetic development data is visible (ALLOW_SYNTHETIC_DATA=true). Items marked SYNTHETIC are fixtures, not real weather.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Active storms" value={kpis.active_storms} sub={`${majors.filter((m) => m.impact_tier === "major").length} major · ${sightings.filter((n) => n.status === "confirmed").length} named · ${kpis.active_alerts} alerts`} />
        <Kpi label="High-priority opportunities" value="–" sub="Opportunity engine: Phase 4" />
        <Kpi label="Pending approvals" value="–" sub="Approval workflow: Phase 4" />
        <Kpi label="Recommended spend" value={fmtUsd(storms.filter((x) => !x.is_synthetic).reduce((t, x) => t + (x.recommended_budget_cents ?? 0), 0))}
          sub={<>Per brand, current storms · unapproved · Approved {fmtUsd(0)}</>} />
        <Kpi label="Data sources" value={`${healthy}/${enabled.length}`} tone={healthy === enabled.length ? "ok" : "warn"}
          sub={<Link href="/system-health" className="text-accent">{nws?.lastSuccessAt ? `NWS updated ${fmtRelative(nws.lastSuccessAt)}` : "NWS: no successful retrieval yet"}</Link>} />
      </div>

      <EarlyWarningPanel sightings={sightings} signals={signals} majors={majors} namedHealthy={namedHealth?.state === "healthy"} />

      <OverviewMapPanel map={map} storms={list} nwsHealthy={nws?.state === "healthy"} />

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader title="Campaign opportunity queue" meta="Phase 4" />
          <table className="w-full text-[13px]">
            <thead className="border-b border-border">
              <tr>{["Priority", "Storm", "Brand", "Market", "Snow / ice", "Arrival", "Score", "Budget", "Status", ""].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
            </thead>
          </table>
          <Empty title="No opportunities yet">
            Scoring is implemented and tested, but opportunities are only generated once brand territories and dealer data are imported.
            Nothing is recommended from assumed territories.
          </Empty>
        </Card>
        <Card>
          <CardHeader title="Recent activity" />
          {activity.length === 0 ? <Empty title="No activity recorded yet" /> : (
            <ul className="divide-y divide-border">
              {activity.map((a, i) => (
                <li key={i} className="flex gap-2 px-4 py-2 text-xs">
                  <Badge tone={a.tone as "ok"}>{a.kind}</Badge>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{a.label}</div>
                    <div className="truncate text-muted">{a.detail}</div>
                  </div>
                  <span className="tabular whitespace-nowrap text-muted">{fmtRelative(a.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
