import { Bell, ChevronDown, CircleUser } from "lucide-react";
import { IMPLEMENTED_PROVIDERS, type SourceHealth } from "@/lib/ingestion/health";
import { fmtRelative } from "@/lib/format";
import { Badge } from "./ui";

export function Topbar({ health, email, devMode }: { health: SourceHealth[]; email: string; devMode: boolean }) {
  const nws = health.find((h) => h.id === "nws_alerts");
  const bad = health.filter((h) => h.enabled && IMPLEMENTED_PROVIDERS.has(h.id) && (h.state === "failing" || h.state === "stale"));
  return (
    <header className="sticky top-0 z-20 flex h-12 items-center gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur">
      <button className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[13px]" title="Client selector (single client in this release)">
        Douglas Dynamics <ChevronDown className="h-3.5 w-3.5 text-muted" />
      </button>
      <select className="rounded-md border border-border bg-surface px-2 py-1 text-[13px]" defaultValue="all" aria-label="Brand filter">
        <option value="all">All brands</option><option>WESTERN</option><option>FISHER</option><option>SnowEx</option>
      </select>
      <select className="hidden rounded-md border border-border bg-surface px-2 py-1 text-[13px] sm:block" defaultValue="72" aria-label="Forecast period">
        <option value="24">Next 24h</option><option value="72">Next 72h</option><option value="168">Next 7 days</option>
      </select>
      <div className="ml-auto flex items-center gap-3">
        {devMode && <Badge tone="warn" title="AUTH_MODE=dev: local development auth. Never enabled in production.">DEV AUTH</Badge>}
        <span className="hidden text-xs text-muted lg:inline">
          NWS last success: <span className="tabular text-text">{fmtRelative(nws?.lastSuccessAt ?? null)}</span>
        </span>
        {bad.length > 0 && <Badge tone="bad">{bad.length} source{bad.length > 1 ? "s" : ""} degraded</Badge>}
        <Bell className="h-4 w-4 text-muted" aria-label="Notifications" />
        <span className="flex items-center gap-1.5 text-xs text-muted"><CircleUser className="h-4 w-4" /><span className="hidden sm:inline">{email}</span></span>
      </div>
    </header>
  );
}
