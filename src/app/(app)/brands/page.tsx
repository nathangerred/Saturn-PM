import { Badge, Card, CardHeader, PageHeader, td, th } from "@/components/ui";
import { getBrands } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function BrandsPage() {
  const brands = await getBrands();
  return (
    <div className="space-y-4">
      <PageHeader title="Brands & Territories" sub="Brand eligibility comes only from imported business data. No territory is inferred." />
      <Card>
        <CardHeader title="Brands" meta="Douglas Dynamics" />
        <table className="w-full text-[13px]">
          <thead className="border-b border-border"><tr>{["Brand", "Dealers", "Territories", "Territory status"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-border">
            {brands.map((b) => (
              <tr key={b.id}>
                <td className={`${td} font-medium`}>{b.name}</td>
                <td className={`${td} tabular`}>{b.dealer_count}</td>
                <td className={`${td} tabular`}>{b.territory_count}</td>
                <td className={td}>{b.territory_count === 0 ? <Badge tone="warn">Territory validation required</Badge> : <Badge tone="ok">Configured</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="border-t border-border px-4 py-3 text-xs text-muted">CSV import for dealers and territories is Phase 4. Template fields are documented in DATA_SOURCES.md.</div>
      </Card>
    </div>
  );
}
