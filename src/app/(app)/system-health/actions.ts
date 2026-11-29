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
