"use server";
import { revalidatePath } from "next/cache";
import { AuthError, requireRole } from "@/lib/auth";
import { sql } from "@/lib/db";

/** Save the Weather Channel's announced name list for a season. Admin only, audited. */
export async function saveSeasonNames(season: number, raw: string): Promise<{ ok: boolean; message: string }> {
  try {
    const user = await requireRole("admin");
    if (!Number.isInteger(season) || season < 2020 || season > 2100) return { ok: false, message: "Invalid season" };
    const names = [...new Set(raw.split(/[\s,;]+/).map((n) => n.trim()).filter(Boolean))];
    const bad = names.filter((n) => !/^[A-Z][a-z]{1,15}$/.test(n));
    if (bad.length) return { ok: false, message: `Names must be single capitalized words: ${bad.slice(0, 5).join(", ")}` };
    await sql().begin(async (tx) => {
      const [prev] = await tx<{ value: Record<string, string[]> }[]>`SELECT value FROM system_settings WHERE key = 'twc_season_names' FOR UPDATE`;
      const value = { ...(prev?.value ?? {}), [String(season)]: names };
      await tx`INSERT INTO system_settings (key, value, updated_by) VALUES ('twc_season_names', ${tx.json(value)}, ${user.id})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`;
      await tx`INSERT INTO audit_logs (actor_id, actor_kind, action, entity_type, entity_id, before, after)
        VALUES (${user.id}, 'user', 'settings.twc_season_names', 'system_settings', ${String(season)},
                ${tx.json(prev?.value?.[String(season)] ?? [])}, ${tx.json(names)})`;
    });
    revalidatePath("/settings");
    return { ok: true, message: `Saved ${names.length} names for ${season}-${String(season + 1).slice(2)}.` };
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, message: e.message };
    throw e;
  }
}
