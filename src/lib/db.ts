import postgres from "postgres";
import { env } from "./env";

type Sql = ReturnType<typeof postgres>;
const g = globalThis as unknown as { __sql?: Sql };

/** Shared pool. Reused across hot reloads in dev. Server-only. */
export function sql(): Sql {
  if (!g.__sql) {
    g.__sql = postgres(env().DATABASE_URL, {
      max: 10,
      idle_timeout: 30,
      connection: { TimeZone: "UTC" },
      onnotice: () => {},
    });
  }
  return g.__sql;
}
