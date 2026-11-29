import { NextResponse } from "next/server";
import { sql } from "@/lib/db";

/** Liveness/readiness for uptime monitors. Exposes no data. */
export async function GET() {
  try {
    await sql()`SELECT 1`;
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
