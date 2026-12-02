import { Card, CardHeader, Empty, PageHeader } from "@/components/ui";
import { getCurrentUser, hasRole } from "@/lib/auth";
import { getSeasonNames } from "@/lib/queries";
import { seasonYear } from "@/lib/storms/cluster";
import { SeasonNamesForm } from "./season-names-form";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const season = seasonYear(new Date());
  const [names, user] = await Promise.all([getSeasonNames(season), getCurrentUser()]);
  return (
    <div className="space-y-4">
      <PageHeader title="Settings" sub="Thresholds, schedules, recipients and AI configuration." />
      <Card>
        <CardHeader title={`Weather Channel name list, ${season}-${String(season + 1).slice(2)}`} meta={`${names.length} names`} />
        <p className="px-4 pt-3 text-xs text-muted">
          Optional. With the list, a name applies as soon as one Weather Channel headline uses it. Without it, a name applies after two.
          The list never assigns a name by itself: a headline is always required.
        </p>
        <SeasonNamesForm season={season} initial={names} disabled={!hasRole(user, "admin")} />
      </Card>
      <Card><Empty title="Other settings next">Thresholds, recipients and schedules currently live in code and the weather_providers table. Credentials are configured server-side only.</Empty></Card>
    </div>
  );
}
