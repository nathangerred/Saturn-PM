"use client";
import { useState, useTransition } from "react";
import { runIngestion } from "./actions";

export function RunButton({ providerId, disabled }: { providerId: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2">
      <button disabled={disabled || pending} onClick={() => start(async () => setMsg((await runIngestion(providerId)).message))}
        className="whitespace-nowrap rounded-md border border-border px-2 py-1 text-xs hover:bg-surface-2 disabled:opacity-40">
        {pending ? "Queuing…" : "Run now"}
      </button>
      {msg && <span className="text-xs text-muted">{msg}</span>}
    </div>
  );
}
