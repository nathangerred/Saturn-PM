export function fmtTime(d: Date | string | null | undefined, tz = "America/Chicago"): string {
  if (!d) return "–";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz, timeZoneName: "short" }).format(new Date(d));
}

export function fmtRelative(d: Date | string | null | undefined, now = Date.now()): string {
  if (!d) return "never";
  const diff = new Date(d).getTime() - now;
  const abs = Math.abs(diff);
  const m = Math.round(abs / 60_000);
  const s = m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
  return diff < 0 ? `${s} ago` : `in ${s}`;
}

export function fmtSnow(min: string | number | null, max: string | number | null): string {
  if (max == null) return "Not stated";
  const lo = min != null ? Number(min) : null;
  return lo != null && lo !== Number(max) ? `${lo}–${Number(max)}"` : `up to ${Number(max)}"`;
}

export function fmtUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);
}

export const LIFECYCLE_LABEL: Record<string, string> = {
  developing: "Developing", forecast: "Forecast", approaching: "Approaching", active: "Active",
  departing: "Departing", post_storm: "Post-storm", archived: "Archived",
};
