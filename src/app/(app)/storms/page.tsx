import Link from "next/link";
import { Badge, Card, CardHeader, Empty, PageHeader, SyntheticBadge, td, th } from "@/components/ui";
import { LIFECYCLE_LABEL, fmtRelative, fmtSnow, fmtTime } from "@/lib/format";
import { getActiveStorms } from "@/lib/queries";
import { TierBadge } from "@/components/early-warning";

export const dynamic = "force-dynamic";

export default async function StormsPage() {
  const storms = await getActiveStorms();
  return (
    <div className="space-y-4">
      <PageHeader title="Storm Tracker" sub="Consolidated storm events built from individual alerts. Names appear only after verification." />
      <Card>
        <CardHeader title="Current storms" meta={`${storms.length}`} />
        {storms.length === 0 ? <Empty title="No current storms" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-border"><tr>{["Storm", "Status", "Impact", "Regions", "Forecast snow", "Ice", "Arrival", "Ends", "Alerts", "Updated"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">
                {storms.map((s) => (
                  <tr key={s.id} className="hover:bg-surface-2">
                    <td className={td}><Link href={`/storms/${s.id}`} className="font-medium text-accent">{s.verified_name ? `Winter Storm ${s.verified_name}` : s.code}</Link> {s.is_synthetic && <SyntheticBadge />}</td>
                    <td className={td}><Badge>{LIFECYCLE_LABEL[s.lifecycle_status]}</Badge></td>
                    <td className={td}><TierBadge tier={s.impact_tier} />{s.impact_tier === "minor" && <span className="text-xs text-muted">Minor</span>}</td>
                    <td className={td}>{s.regions.join(", ") || "–"}</td>
                    <td className={`${td} tabular`}>{fmtSnow(null, s.max_snow_in)}</td>
                    <td className={`${td} tabular`}>{s.max_ice_in ? `${Number(s.max_ice_in)}"` : "–"}</td>
                    <td className={`${td} tabular`}>{fmtTime(s.starts_at)}</td>
                    <td className={`${td} tabular`}>{fmtTime(s.ends_at)}</td>
                    <td className={`${td} tabular`}>{s.alert_count}</td>
                    <td className={`${td} tabular text-muted`}>{fmtRelative(s.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
