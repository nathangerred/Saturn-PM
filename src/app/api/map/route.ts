import { NextResponse } from "next/server";
import { AuthError, requireRole } from "@/lib/auth";
import { getMapLayers } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    await requireRole("viewer");
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
  const storm = new URL(req.url).searchParams.get("storm");
  if (storm && !/^[0-9a-f-]{36}$/i.test(storm)) return NextResponse.json({ error: "invalid storm id" }, { status: 400 });
  return NextResponse.json(await getMapLayers(storm ?? undefined), { headers: { "Cache-Control": "private, max-age=60" } });
}
