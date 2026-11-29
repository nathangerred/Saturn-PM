import { Card, CardHeader, Empty, PageHeader, SyntheticBadge, td, th } from "@/components/ui";
import { getDealers } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function DealersPage() {
  const dealers = await getDealers();
  return (
    <div className="space-y-4">
      <PageHeader title="Dealers" sub="Dealer locations and brand relationships from imported data." />
      <Card>
        <CardHeader title="Dealers" meta={`${dealers.length}`} />
        {dealers.length === 0 ? <Empty title="No dealers imported">CSV import arrives in Phase 4.</Empty> : (
          <table className="w-full text-[13px]">
            <thead className="border-b border-border"><tr>{["Dealer", "Location", "Brands", "Priority", "Service radius", "Geocode"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">
              {dealers.map((d) => (
                <tr key={d.id}>
                  <td className={td}><span className="font-medium">{d.name}</span> {d.is_synthetic && <SyntheticBadge />}</td>
                  <td className={td}>{[d.city, d.region_code, d.country_code].filter(Boolean).join(", ")}</td>
                  <td className={td}>{d.brands ?? "–"}</td>
                  <td className={`${td} tabular`}>{d.market_priority ?? "–"}</td>
                  <td className={`${td} tabular`}>{d.service_radius_km ? `${Number(d.service_radius_km)} km` : "–"}</td>
                  <td className={td}>{d.geocode_source ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
