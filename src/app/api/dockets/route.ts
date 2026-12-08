import { NextResponse } from "next/server";
import {
  createDayDocket,
  listDayDockets,
  requireDocketsSession,
} from "@/lib/day-dockets-server";
import type { DayDocketFilter } from "@/lib/day-dockets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireDocketsSession();
  if (!access.ok) return access.response;

  const { searchParams } = new URL(request.url);
  const filter = (searchParams.get("filter") || "all") as DayDocketFilter;
  const projectId = searchParams.get("projectId");
  const fromDate = searchParams.get("fromDate");
  const toDate = searchParams.get("toDate");
  const mine = searchParams.get("mine") === "1";

  try {
    const dockets = await listDayDockets({
      organisationId: access.ctx.organisationId,
      workerId: mine ? access.ctx.workerId : null,
      filter,
      projectId,
      fromDate,
      toDate,
    });
    return NextResponse.json({ dockets });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "Failed to load dockets." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const access = await requireDocketsSession();
  if (!access.ok) return access.response;

  if (!access.ctx.workerId) {
    return NextResponse.json(
      { error: "Worker profile is required to submit a docket." },
      { status: 403 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const result = await createDayDocket({
      organisationId: access.ctx.organisationId,
      workerId: access.ctx.workerId,
      payload: {
        projectId: String(body.projectId ?? ""),
        docketDate: body.docketDate ? String(body.docketDate) : undefined,
        workDescription: String(body.workDescription ?? ""),
        hoursWorked:
          body.hoursWorked == null || body.hoursWorked === ""
            ? null
            : Number(body.hoursWorked),
        plantMaterials: body.plantMaterials == null ? null : String(body.plantMaterials),
        photoUrls: Array.isArray(body.photoUrls)
          ? body.photoUrls.map(String)
          : [],
        isSigned: body.isSigned === true,
        clientName: body.clientName == null ? null : String(body.clientName),
        clientSignature:
          body.clientSignature == null ? null : String(body.clientSignature),
        unsignedReason:
          body.unsignedReason == null ? null : String(body.unsignedReason),
      },
    });

    if (result.error || !result.docket) {
      return NextResponse.json({ error: result.error || "Failed to create." }, { status: 400 });
    }
    return NextResponse.json({ docket: result.docket });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "Failed to create docket." },
      { status: 500 }
    );
  }
}
