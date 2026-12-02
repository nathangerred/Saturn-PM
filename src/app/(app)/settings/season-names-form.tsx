"use client";
import { useState, useTransition } from "react";
import { saveSeasonNames } from "./actions";

export function SeasonNamesForm({ season, initial, disabled }: { season: number; initial: string[]; disabled: boolean }) {
  const [value, setValue] = useState(initial.join(", "));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2 px-4 py-3">
      <textarea value={value} onChange={(e) => setValue(e.target.value)} disabled={disabled} rows={3}
        placeholder="Paste the announced list, e.g. Alston, Blair, Cyrus ..."
        className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-[13px]" />
      <div className="flex items-center gap-3">
        <button disabled={disabled || pending} onClick={() => start(async () => setMsg((await saveSeasonNames(season, value)).message))}
          className="rounded-md border border-border px-3 py-1 text-xs hover:bg-surface-2 disabled:opacity-40">{pending ? "Saving…" : "Save"}</button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </div>
  );
}
