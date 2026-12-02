import Link from "next/link";
import { Badge, Card, CardHeader, Empty, SyntheticBadge, type Tone } from "./ui";
import { fmtRelative } from "@/lib/format";
import type { SightingRow, StormRow } from "@/lib/queries";

const HAZARD: Record<string, string> = {
  winter_storm: "Winter storm", heavy_snow: "Snow", blizzard: "Blizzard", ice: "Ice", lake_effect_snow: "Lake-effect snow",
};

export function TierBadge({ tier }: { tier: StormRow["impact_tier"] }) {
  if (!tier || tier === "minor") return null;
  const tone: Tone = tier === "major" ? "bad" : "warn";
  return <Badge tone={tone} title={tier === "major" ? "8\"+ snow, 0.25\"+ ice, or blizzard/ice storm warning" : "4\"+ snow, 0.1\"+ ice, or winter storm warning"}>{tier === "major" ? "Major" : "Significant"}</Badge>;
}

export function NamedBadge({ name }: { name: string }) {
  return <Badge tone="info" title="Named by The Weather Channel">Winter Storm {name}</Badge>;
}

export function EarlyWarningPanel({ sightings, signals, majors, namedHealthy }: {
  sightings: SightingRow[];
  signals: { id: string; office: string | null; hazard: string; valid_days: string | null; excerpt: string; regions: string[]; issued_at: Date; source_url: string | null }[];
  majors: StormRow[];
  namedHealthy: boolean;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader title="Named storms" meta="The Weather Channel" />
        {sightings.length === 0 ? (
          <Empty title={namedHealthy ? "No named storms in the last 3 weeks" : "Named storm watch unavailable"}>
            {namedHealthy ? "Checked every 30 minutes. Names apply automatically from Weather Channel headlines." : "The headline feed is stale or failing. See System Health."}
          </Empty>
        ) : (
          <ul className="divide-y divide-border">
            {sightings.map((n) => {
              const lead = n.articles.find((a) => a.isTwc) ?? n.articles[0];
              return (
                <li key={n.id} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">Winter Storm {n.name}</span>
                    {n.status === "confirmed" ? <Badge tone="ok">Confirmed</Badge> : <Badge tone="warn" title={n.confirmation_reason ?? ""}>Candidate</Badge>}
                    <span className="text-xs text-muted">{fmtRelative(n.first_published_at)}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted">
                    {n.region_terms.length ? n.region_terms.map((t) => t.replace(/\b\w/g, (c) => c.toUpperCase())).join(", ") : "Region not stated"}
                    {" · "}{n.twc_headline_count} TWC headline{n.twc_headline_count === 1 ? "" : "s"}
                  </div>
                  {lead && <a href={lead.url} target="_blank" rel="noreferrer" className="mt-0.5 block truncate text-xs text-accent">{lead.title}</a>}
                  <div className="mt-1 flex flex-wrap gap-1 text-xs">
                    {n.storms.length === 0
                      ? <span className="text-muted">Not yet linked to an NWS storm (often named before warnings)</span>
                      : n.storms.map((s) => <Link key={s.id} href={`/storms/${s.id}`} className="text-accent">{s.code}</Link>)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader title="Early signals" meta="NWS Hazardous Weather Outlooks" />
        {signals.length === 0 ? <Empty title="No winter hazards in current outlooks" /> : (
          <ul className="max-h-72 divide-y divide-border overflow-y-auto">
            {signals.map((s) => (
              <li key={s.id} className="px-4 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={["blizzard", "winter_storm", "ice"].includes(s.hazard) ? "warn" : "neutral"}>{HAZARD[s.hazard] ?? s.hazard}</Badge>
                  <span className="font-medium">{s.regions.join(", ")}</span>
                  <span className="text-muted">{s.valid_days} · NWS {s.office?.replace(/^K/, "")} · {fmtRelative(s.issued_at)}</span>
                </div>
                <div className="mt-0.5 text-muted">“{s.excerpt}”</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader title="Major and significant storms" meta="contractor overtime" />
        {majors.length === 0 ? <Empty title="None right now">Major: 8&quot;+ snow, 0.25&quot;+ ice, or a blizzard/ice storm warning. 1 to 3 inch events are not listed.</Empty> : (
          <ul className="divide-y divide-border">
            {majors.map((s) => (
              <li key={s.id} className="px-4 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Link href={`/storms/${s.id}`} className="font-medium text-accent">{s.verified_name ? `Winter Storm ${s.verified_name}` : s.code}</Link>
                  <TierBadge tier={s.impact_tier} />
                  {s.is_synthetic && <SyntheticBadge />}
                  <span className="font-medium">{s.regions.join(", ")}</span>
                </div>
                <div className="mt-0.5 text-muted">{s.impact_reasons.join("; ")}</div>
                <div className="mt-0.5">
                  {s.recommended_budget_cents ? <span className="font-medium">Recommend ${(s.recommended_budget_cents / 100).toLocaleString("en-US")}</span> : <span className="text-muted">No spend recommended</span>}
                  {s.est_population != null && <span className="text-muted"> · ~{s.est_population >= 1e6 ? `${(s.est_population / 1e6).toFixed(1)}M` : `${Math.round(s.est_population / 1000)}K`} residents</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
