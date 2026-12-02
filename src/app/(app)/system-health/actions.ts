"use server";
import { revalidatePath } from "next/cache";
import { AuthError, requireRole } from "@/lib/auth";
import { enqueueManual, MANUAL_JOBS } from "@/lib/jobs";
import { sql } from "@/lib/db";

export async function runIngestion(providerId: string): Promise<{ ok: boolean; message: string }> {
  try {
    const user = await requireRole("admin");
    if (!(providerId in MANUAL_JOBS)) return { ok: false, message: "This source has no ingestion job yet." };
    const id = await enqueueManual(providerId as keyof typeof MANUAL_JOBS);
    await sql()`INSERT INTO audit_logs (actor_id, actor_kind, action, entity_type, entity_id) VALUES (${user.id}, 'user', 'ingestion.manual_run', 'weather_provider', ${providerId})`;
    revalidatePath("/system-health");
    return { ok: true, message: id ? "Queued. The worker will run it within seconds." : "A run is already queued or in progress." };
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, message: e.message };
    return { ok: false, message: "Could not queue the job. Is the worker running and initialized?" };
  }
}

export async function sendTestNotification(): Promise<{ ok: boolean; message: string }> {
  try {
    const user = await requireRole("admin");
    const { sendTestNotifications } = await import("@/lib/notify/dispatcher");
    const results = await sendTestNotifications();
    if (!results.length) return { ok: false, message: "No channel configured." };
    await sql()`INSERT INTO audit_logs (actor_id, actor_kind, action, entity_type, entity_id, after)
      VALUES (${user.id}, 'user', 'notifications.test', 'notification_channels', 'all', ${sql().json(results.map((r) => ({ channel: r.channel, ok: r.ok, status: r.status ?? null })))})`;
    return { ok: results.every((r) => r.ok), message: results.map((r) => `${r.channel}: ${r.ok ? "sent" : `failed (${r.status ?? r.detail})`}`).join(" · ") };
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, message: e.message };
    return { ok: false, message: "Test failed to run." };
  }
}
