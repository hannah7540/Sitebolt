export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

import { NextResponse } from "next/server";
import { resolveRequestAuthUser } from "@/lib/auth-request-user";
import { resolveAccountsTimesheetCallerContext } from "@/lib/accounts-api-auth";
import { deleteCalendarLeaveItem } from "@/lib/calendar-leave-item-delete";
import { isProjectUuid } from "@/lib/project-resolver";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import {
  recordBelongsToOrganisationStrict,
  resolveActiveOrganisationIdFromRequest,
} from "@/lib/tenant-scope";
import { toTimesheetDateKey } from "@/lib/timesheet-utils";

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(req: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: "Server configuration error." }, { status: 500 });
  }

  const user = await resolveRequestAuthUser(req);
  if (!user) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  const caller = await resolveAccountsTimesheetCallerContext(admin, user);
  if (!caller.canManage) {
    return NextResponse.json(
      { error: "Not authorized to delete leave." },
      { status: 403 }
    );
  }

  const orgId = resolveActiveOrganisationIdFromRequest(req);
  if (!orgId) {
    return NextResponse.json(
      { error: "Select a company before deleting leave." },
      { status: 400 }
    );
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const workerId = readString(body?.workerId);
  const workDate = toTimesheetDateKey(readString(body?.workDate));
  if (!isProjectUuid(workerId) || !workDate) {
    return NextResponse.json(
      { error: "A worker and date are required." },
      { status: 400 }
    );
  }

  const workerLookup = await admin
    .from("workers")
    .select("id, organisation_id")
    .eq("id", workerId)
    .maybeSingle();
  if (workerLookup.error || !workerLookup.data) {
    return NextResponse.json(
      { error: workerLookup.error?.message ?? "Worker not found." },
      { status: 404 }
    );
  }
  if (!recordBelongsToOrganisationStrict(workerLookup.data, orgId)) {
    return NextResponse.json(
      { error: "That worker is outside the active company." },
      { status: 403 }
    );
  }

  const result = await deleteCalendarLeaveItem(admin, {
    workerId,
    workDate,
    eventId: readString(body?.eventId) || null,
    leaveRequestId: readString(body?.leaveRequestId) || null,
    leaveType: readString(body?.leaveType) || null,
    displayCode: readString(body?.displayCode) || null,
    leaveKind: readString(body?.leaveKind) || null,
  });

  if (result.error) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({ success: true, ...result, error: null });
}
