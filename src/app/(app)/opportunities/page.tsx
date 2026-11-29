import { Card, Empty, PageHeader } from "@/components/ui";

export default function Page() {
  return (
    <div className="space-y-4">
      <PageHeader title="Campaign Opportunities" sub="Explainable, human-approved recommendations by brand and market." />
      <Card><Empty title="Not built yet">Phase 4. The scoring engine is implemented and unit-tested; this queue fills once brand territories and dealer data are imported.</Empty></Card>
    </div>
  );
}
