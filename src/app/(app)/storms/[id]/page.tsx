import { notFound } from "next/navigation";
import { StormMap } from "@/components/storm-map";
import { Badge, Card, CardHeader, Empty, PageHeader, SyntheticBadge, td, th } from "@/components/ui";
import { LIFECYCLE_LABEL, fmtRelative, fmtSnow, fmtTime } from "@/lib/format";
import { getMapLayers, getStorm } from "@/lib/queries";
import { TierBadge } from "@/components/early-warning";
import { BudgetCard } from "@/components/budget-card";

export const dynamic = "force-dynamic";

export default async function StormDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getStorm(id);
  if (!data) notFound();
  const { storm, alerts, revisions, timeline } = data;
  const map = await getMapLayers(id);
  return (
    <div className="space-y-4">
      <PageHeader
        title={storm.verified_name ? `Winter Storm ${storm.verified_name}` : storm.code}
        sub={<span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs">{storm.code}</span>
          <Badge>{LIFECYCLE_LABEL[storm.lifecycle_status]}</Badge>
          {storm.verified_name
            ? <Badge tone="ok" title={storm.name_source ?? ""}>Named by The Weather Channel</Badge>
            : <Badge title="No reliable source has named this storm">Unnamed</Badge>}
          {storm.verified_name && storm.name_source_url && <a href={storm.name_source_url} target="_blank" rel="noreferrer" className="text-xs text-accent">Source headline</a>}
          <TierBadge tier={storm.impact_tier} />
          {storm.is_synthetic && <SyntheticBadge />}
          {storm.manual_lock && <Badge tone="warn">Manual lock</Badge>}
        </span>}
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader title="Footprint" meta="Union of associated NWS alert areas" />
          <StormMap data={map} height={420} focusStormId={id} />
        </Card>
        <Card>
          <CardHeader title="Forecast summary" />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-4 py-3 text-[13px]">
            <dt className="text-muted">Regions</dt><dd>{storm.regions.join(", ") || "–"}</dd>
            <dt className="text-muted">Impact</dt><dd>{storm.impact_tier ? `${storm.impact_tier[0].toUpperCase()}${storm.impact_tier.slice(1)}` : "–"}{storm.impact_reasons.length > 0 && <span className="text-xs text-muted"> ({storm.impact_reasons.join("; ")})</span>}</dd>
            <dt className="text-muted">Impact window</dt><dd className="tabular">{fmtTime(storm.starts_at)} → {fmtTime(storm.ends_at)}</dd>
            <dt className="text-muted">Forecast snow</dt><dd className="tabular">{fmtSnow(null, storm.max_snow_in)} <span className="text-xs text-muted">(max stated in alert text)</span></dd>
            <dt className="text-muted">Forecast ice</dt><dd className="tabular">{storm.max_ice_in ? `${Number(storm.max_ice_in)}"` : "Not stated"}</dd>
            <dt className="text-muted">Observed snow</dt><dd><span className="text-muted">No observations ingested yet (Phase 3)</span></dd>
            <dt className="text-muted">Season</dt><dd className="tabular">{storm.season}–{String(storm.season + 1).slice(2)}</dd>
            <dt className="text-muted">Last updated</dt><dd className="tabular">{fmtRelative(storm.updated_at)}</dd>
          </dl>
          <div className="border-t border-border px-4 py-3 text-xs text-muted">
            Forecast values come from explicit statements in NWS alert text. Quantitative WPC snowfall and ice grids are not yet integrated.
          </div>
        </Card>
      </div>
      <BudgetCard cents={storm.recommended_budget_cents} rationale={storm.budget_rationale} />
      <Card>
        <CardHeader title="Associated alerts" meta={`${alerts.length}`} />
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b border-border"><tr>{["Event", "Area", "Office", "Snow", "Ice", "Certainty", "Onset", "Ends", "Geometry", "State", "Source"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">
              {alerts.map((a) => (
                <tr key={a.id}>
                  <td className={td}><div className="font-medium">{a.event_type}</div>
                    {a.parse_notes?.accumulationMatches?.[0] && <div className="mt-0.5 max-w-80 text-xs text-muted" title="Sentence the amount was parsed from">“{a.parse_notes.accumulationMatches[0].text}”</div>}</td>
                  <td className={`${td} max-w-64 text-xs`}>{a.area_desc}</td>
                  <td className={td}>{a.issuing_office ?? "–"}</td>
                  <td className={`${td} tabular`}>{fmtSnow(a.snow_min_in, a.snow_max_in)}
                    {a.parse_notes?.elevationDependent && <div className="text-xs text-warn" title="Representative amount is the lowest elevation tier">Elevation-dependent; mountains up to {a.parse_notes.snowHighElevationMaxIn}{"\""}</div>}
                    {a.parse_notes?.locationVaries && <div className="text-xs text-warn">Varies by location in this alert</div>}</td>
                  <td className={`${td} tabular`}>{a.ice_max_in ? `${Number(a.ice_max_in)}"` : "–"}</td>
                  <td className={td}>{a.certainty ?? "–"}</td>
                  <td className={`${td} tabular`}>{fmtTime(a.onset_at)}</td>
                  <td className={`${td} tabular`}>{fmtTime(a.ends_at ?? a.expires_at)}</td>
                  <td className={td}><Badge tone={a.geom_source === "unresolved" ? "warn" : "neutral"}>{a.geom_source.replace("_", " ")}</Badge></td>
                  <td className={td}>{a.is_active ? <Badge tone="ok">Active</Badge> : <Badge>Ended</Badge>}</td>
                  <td className={td}>{a.provider_id === "synthetic" ? <SyntheticBadge /> : a.source_url ? <a href={a.source_url} className="text-accent" target="_blank" rel="noreferrer">NWS</a> : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Forecast revisions" meta="alert content changes" />
          {revisions.length === 0 ? <Empty title="No revisions" /> : (
            <ul className="divide-y divide-border text-xs">
              {revisions.map((r, i) => <li key={i} className="flex justify-between px-4 py-2"><span>{r.event_type}{r.snow_max_in != null && ` · ${r.snow_max_in}"`}</span><span className="tabular text-muted">{fmtTime(r.recorded_at)}</span></li>)}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title="Campaign opportunities" />
          <Empty title="None yet">Generated in Phase 4 once territories are imported.</Empty>
        </Card>
        <Card>
          <CardHeader title="Activity" />
          {timeline.length === 0 ? <Empty title="No activity" /> : (
            <ul className="divide-y divide-border text-xs">
              {timeline.map((t, i) => <li key={i} className="flex justify-between px-4 py-2"><span>{t.action}</span><span className="tabular text-muted">{fmtTime(t.created_at)}</span></li>)}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
