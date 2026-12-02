import { Card, CardHeader } from "./ui";

export function BudgetCard({ cents, rationale }: { cents: number | null; rationale: { factor: string; text: string }[] }) {
  return (
    <Card>
      <CardHeader title="Recommended budget" meta="per brand campaign · recommendation only" />
      <div className="px-4 py-3">
        <div className="tabular text-2xl font-semibold">{cents == null ? "–" : cents === 0 ? "No spend" : `$${(cents / 100).toLocaleString("en-US")}`}</div>
        <ul className="mt-2 space-y-1 text-[13px]">
          {rationale.map((r, i) => (
            <li key={i} className="flex gap-2">
              <span className="w-24 shrink-0 text-xs uppercase tracking-wide text-muted">{r.factor}</span>
              <span>{r.text}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">Residents counted from 2020 Census tract population centers inside the storm footprint. Nothing is spent without approval.</p>
      </div>
    </Card>
  );
}
