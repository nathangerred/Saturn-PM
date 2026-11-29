import { Card, Empty, PageHeader } from "@/components/ui";

export default function Page() {
  return (
    <div className="space-y-4">
      <PageHeader title="Campaigns" sub="Approved, scheduled and completed campaigns." />
      <Card><Empty title="Not built yet">Phase 4. No campaign is ever launched or funded automatically.</Empty></Card>
    </div>
  );
}
