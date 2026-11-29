import postgres from "postgres";
import { runMigrations } from "@/lib/migrations";

export const TEST_DB = process.env.TEST_DATABASE_URL;
export const describeDb = TEST_DB ? (await import("vitest")).describe : (await import("vitest")).describe.skip;

export async function freshDb() {
  const sql = postgres(TEST_DB!, { onnotice: () => {}, max: 5, connection: { TimeZone: "UTC" } });
  await sql.unsafe(`DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;`);
  await runMigrations(sql, undefined, () => {});
  return sql;
}

export function stubFetch(responses: (() => Response)[]) {
  let i = 0;
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const r = responses[Math.min(i++, responses.length - 1)];
    return r();
  }) as unknown as typeof fetch;
  return Object.assign(f, { calls });
}

export const json = (body: unknown, headers: Record<string, string> = {}) => () =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/geo+json", ...headers } });
