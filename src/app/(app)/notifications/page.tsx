import { Badge, Card, CardHeader, Empty, PageHeader, SyntheticBadge, td, th, type Tone } from "@/components/ui";
import { fmtTime } from "@/lib/format";
import { getAlertEvents } from "@/lib/queries";

export const dynamic = "force-dynamic";

const PRIORITY: Record<string, Tone> = { high: "bad", normal: "info", low: "neutral" };
const TYPE: Record<string, string> = {
  named_storm_announced: "Named storm", named_storm_matched: "Name linked", major_storm: "Major storm",
  storm_upgraded: "Significant storm", early_signal: "Early signal", source_failing: "Source failing", source_recovered: "Source recovered",
};

export default async function NotificationsPage() {
  const events = await getAlertEvents(100);
  return (
    <div className="space-y-4">
      <PageHeader title="Notification History" sub="Every alert-worthy event, recorded once. Delivery to push and email starts when recipients and credentials are configured." />
      <Card>
        <CardHeader title="Alert events" meta={`${events.length}`} />
        {events.length === 0 ? <Empty title="No events yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-border"><tr>{["When", "Priority", "Type", "Event", "Delivery"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">
                {events.map((e) => (
                  <tr key={e.id}>
                    <td className={`${td} tabular whitespace-nowrap`}>{fmtTime(e.created_at)}</td>
                    <td className={td}><Badge tone={PRIORITY[e.priority]}>{e.priority}</Badge></td>
                    <td className={`${td} whitespace-nowrap`}>{TYPE[e.type] ?? e.type}</td>
                    <td className={td}>
                      <div className="font-medium">{e.url ? <a href={e.url} className="text-accent">{e.title}</a> : e.title} {e.is_synthetic && <SyntheticBadge />}</div>
                      <div className="text-xs text-muted">{e.body}</div>
                    </td>
                    <td className={`${td} text-xs text-muted`}>{e.dispatched_at ? `Sent ${fmtTime(e.dispatched_at)}` : "Not sent (channels not configured)"}</td>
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
