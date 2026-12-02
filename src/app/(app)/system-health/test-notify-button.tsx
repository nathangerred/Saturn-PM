"use client";
import { useState, useTransition } from "react";
import { sendTestNotification } from "./actions";

export function TestNotifyButton({ disabled }: { disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2">
      {msg && <span className="text-xs text-muted">{msg}</span>}
      <button disabled={disabled || pending} onClick={() => start(async () => setMsg((await sendTestNotification()).message))}
        className="whitespace-nowrap rounded-md border border-border px-2 py-1 text-xs hover:bg-surface-2 disabled:opacity-40">
        {pending ? "Sending…" : "Send test"}
      </button>
    </div>
  );
}
