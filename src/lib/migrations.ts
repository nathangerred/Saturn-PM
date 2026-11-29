import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import type { Sql } from "postgres";

/**
 * Forward-only SQL migrations. Each file runs once in a transaction and is
 * recorded with its checksum; editing an applied file aborts the run.
 */
export async function runMigrations(sql: Sql, dir = path.join(process.cwd(), "db", "migrations"), log = console.log) {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`;
  const applied = new Map((await sql<{ name: string; checksum: string }[]>`SELECT name, checksum FROM schema_migrations`).map((r) => [r.name, r.checksum]));
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    const body = await readFile(path.join(dir, f), "utf8");
    const sum = createHash("sha256").update(body).digest("hex");
    if (applied.has(f)) {
      if (applied.get(f) !== sum) throw new Error(`Migration ${f} was modified after being applied. Create a new migration instead.`);
      continue;
    }
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`INSERT INTO schema_migrations (name, checksum) VALUES (${f}, ${sum})`;
    });
    log(`applied ${f}`);
  }
}
