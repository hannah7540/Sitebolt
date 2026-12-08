import { NextResponse } from "next/server";
import { getDayDocketStats, requireDocketsSession } from "@/lib/day-dockets-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const access = await requireDocketsSession();
  if (!access.ok) return access.response;
  if (!access.ctx.canManage && !access.ctx.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const stats = await getDayDocketStats(access.ctx.organisationId);
    return NextResponse.json({ stats });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "Failed to load stats." },
      { status: 500 }
    );
  }
}
