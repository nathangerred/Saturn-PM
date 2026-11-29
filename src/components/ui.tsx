import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...a: Parameters<typeof clsx>) => twMerge(clsx(a));

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <section className={cn("rounded-lg border border-border bg-surface", className)}>{children}</section>;
}

export function CardHeader({ title, meta, action }: { title: string; meta?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
      <div className="flex items-baseline gap-2">
        <h2 className="text-[13px] font-semibold">{title}</h2>
        {meta && <span className="text-xs text-muted">{meta}</span>}
      </div>
      {action}
    </div>
  );
}

const TONES = {
  neutral: "bg-surface-2 text-muted border-border",
  ok: "text-ok border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[color-mix(in_srgb,var(--ok)_10%,transparent)]",
  warn: "text-warn border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)]",
  bad: "text-bad border-[color-mix(in_srgb,var(--bad)_35%,transparent)] bg-[color-mix(in_srgb,var(--bad)_10%,transparent)]",
  info: "text-info border-[color-mix(in_srgb,var(--info)_35%,transparent)] bg-[color-mix(in_srgb,var(--info)_10%,transparent)]",
  synthetic: "text-synthetic border-[color-mix(in_srgb,var(--synthetic)_40%,transparent)] bg-[color-mix(in_srgb,var(--synthetic)_10%,transparent)]",
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: React.ReactNode; title?: string }) {
  return <span title={title} className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-px text-[11px] font-medium", TONES[tone])}>{children}</span>;
}

export function SyntheticBadge() {
  return <Badge tone="synthetic" title="Development fixture. Not real weather data.">SYNTHETIC</Badge>;
}

const TEXT_TONE: Record<Tone, string> = { neutral: "", ok: "text-ok", warn: "text-warn", bad: "text-bad", info: "text-info", synthetic: "text-synthetic" };

export function Kpi({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: Tone }) {
  return (
    <div className="rounded-lg border border-border bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={cn("tabular mt-1 text-2xl font-semibold tracking-tight", tone && TEXT_TONE[tone])}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="px-4 py-8 text-center">
      <div className="text-[13px] font-medium">{title}</div>
      {children && <div className="mx-auto mt-1 max-w-md text-xs text-muted">{children}</div>}
    </div>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
      </div>
      {actions}
    </div>
  );
}

export const th = "px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted";
export const td = "px-3 py-2 align-top";
