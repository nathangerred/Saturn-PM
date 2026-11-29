import { Card, Empty, PageHeader } from "@/components/ui";

export default function Page() {
  return (
    <div className="space-y-4">
      <PageHeader title="Notification History" sub="Push, email and SMS delivery log with deduplication." />
      <Card><Empty title="Not built yet">Phase 5. The outbox and dedupe tables already exist in the schema.</Empty></Card>
    </div>
  );
}
