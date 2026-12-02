"use client";
import Link from "next/link";
import { useState } from "react";
import { StormMap, type MapData } from "./storm-map";
import { Badge, Card, CardHeader, Empty, SyntheticBadge, cn } from "./ui";
import { TierBadge } from "./early-warning";
import { LIFECYCLE_LABEL, fmtRelative, fmtSnow, fmtTime } from "@/lib/format";

export interface StormListItem {
  id: string; code: string; name: string | null; status: string; regions: string[]; startsAt: string | null;
  endsAt: string | null; snowMax: string | null; iceMax: string | null; updatedAt: string; synthetic: boolean;
  alertCount: number; topEvent: string | null; hasFootprint: boolean; tier: "minor" | "significant" | "major" | null;
}

const STATUS_TONE: Record<string, "bad" | "warn" | "info" | "neutral"> = {
  active: "bad", approaching: "warn", departing: "warn", forecast: "info", developing: "neutral", post_storm: "neutral",
};

export function OverviewMapPanel({ map, storms, nwsHealthy }: { map: MapData; storms: StormListItem[]; nwsHealthy: boolean }) {
  const [focus, setFocus] = useState<string | null>(null);
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <Card>
        <CardHeader title="United States & Canada" meta={`${map.alerts.features.length} active alert areas`}
          action={focus && <button onClick={() => setFocus(null)} className="text-xs text-accent">Show all</button>} />
        <StormMap data={map} height={500} focusStormId={focus} onSelectStorm={setFocus} />
      </Card>
      <Card className="flex max-h-[548px] flex-col">
        <CardHeader title="Active storms" meta={storms.length ? `${storms.length}` : undefined} />
        <div className="flex-1 overflow-y-auto">
          {storms.length === 0 ? (
            nwsHealthy
              ? <Empty title="No active winter storms">The latest successful NWS retrieval returned no qualifying winter alerts.</Empty>
              : <Empty title="Storm status unknown">Weather data is stale or unavailable. This does not mean there are no storms. Check System Health.</Empty>
          ) : (
            <ul className="divide-y divide-border">
              {storms.map((s) => (
                <li key={s.id}>
                  <button onClick={() => setFocus(s.id)} className={cn("block w-full px-4 py-2.5 text-left hover:bg-surface-2", focus === s.id && "bg-surface-2")}>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{s.name ? `Winter Storm ${s.name}` : s.code}</span>
                      {s.synthetic && <SyntheticBadge />}
                      <Badge tone={STATUS_TONE[s.status] ?? "neutral"}>{LIFECYCLE_LABEL[s.status] ?? s.status}</Badge>
                      <TierBadge tier={s.tier} />
                    </div>
                    <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted">
                      <span>{s.regions.join(", ") || "Region unresolved"}</span>
                      <span className="tabular">{s.iceMax ? `Ice ${Number(s.iceMax)}"` : `Snow ${fmtSnow(null, s.snowMax)}`}</span>
                      <span>Arrives {fmtTime(s.startsAt)}</span>
                      <span>{s.topEvent ?? "–"}</span>
                      <span>{s.alertCount} alert{s.alertCount === 1 ? "" : "s"}{!s.hasFootprint && " · no geometry"}</span>
                      <span>Updated {fmtRelative(s.updatedAt)}</span>
                    </div>
                    <Link href={`/storms/${s.id}`} className="mt-1 inline-block text-xs text-accent" onClick={(e) => e.stopPropagation()}>Details →</Link>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}
