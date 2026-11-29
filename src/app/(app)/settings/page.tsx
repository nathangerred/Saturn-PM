import { Card, Empty, PageHeader } from "@/components/ui";

export default function Page() {
  return (
    <div className="space-y-4">
      <PageHeader title="Settings" sub="Thresholds, schedules, recipients and AI configuration." />
      <Card><Empty title="Not built yet">Settings UI comes next. Defaults currently live in code (src/lib/scoring/config.ts) and weather_providers. Credentials are configured server-side only.</Empty></Card>
    </div>
  );
}
