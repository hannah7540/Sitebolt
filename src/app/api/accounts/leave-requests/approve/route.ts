export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { resolveRequestAuthUser } from "@/lib/auth-request-user";
import { resolveAccountsTimesheetCallerContext } from "@/lib/accounts-api-auth";
import { isProjectUuid } from "@/lib/project-resolver";
import {
  recordBelongsToOrganisationStrict,
  resolveActiveOrganisationIdFromRequest,
} from "@/lib/tenant-scope";
import { isSupabaseMissingColumnError } from "@/lib/supabase-errors";
import {
  getLeaveEndDate,
  getLeaveStartDate,
  isLeaveRequestApproved,
  isLeaveRequestPending,
} from "@/lib/leave-requests";
import { syncApprovedLeaveDailyCalendarEvents } from "@/lib/worker-calendar-events";
import {
  formatLeaveTimesheetApprovalToast,
  generateTimesheetsForApprovedLeave,
} from "@/lib/leave-timesheet-generator";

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
      { error: "Not authorized to approve leave." },
      { status: 403 }
    );
  }

  const orgId = resolveActiveOrganisationIdFromRequest(req);
  if (!orgId) {
    return NextResponse.json(
      { error: "Select a company before approving leave." },
      { status: 400 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const requestId = String(body.requestId ?? "").trim();
  const workerId = String(body.workerId ?? "").trim();
  if (!isProjectUuid(requestId) || !isProjectUuid(workerId)) {
    return NextResponse.json(
      { error: "A leave request and worker are required." },
      { status: 400 }
    );
  }

  const leaveLookup = await admin
    .from("leave_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();

  if (leaveLookup.error || !leaveLookup.data) {
    return NextResponse.json(
      { error: leaveLookup.error?.message ?? "Leave request not found." },
      { status: 404 }
    );
  }

  const leave = leaveLookup.data as Record<string, unknown>;
  if (String(leave.worker_id ?? "") !== workerId) {
    return NextResponse.json(
      { error: "Leave request does not belong to that worker." },
      { status: 403 }
    );
  }

  const workerLookup = await admin
    .from("workers")
    .select("id, organisation_id, state, worker_category")
    .eq("id", workerId)
    .maybeSingle();

  if (workerLookup.error || !workerLookup.data) {
    return NextResponse.json(
      { error: workerLookup.error?.message ?? "Worker not found." },
      { status: 404 }
    );
  }

  const worker = workerLookup.data as Record<string, unknown>;
  if (!recordBelongsToOrganisationStrict(worker, orgId)) {
    return NextResponse.json(
      { error: "That worker is outside the active company." },
      { status: 403 }
    );
  }

  if (
    "organisation_id" in leave &&
    leave.organisation_id != null &&
    String(leave.organisation_id) !== "" &&
    !recordBelongsToOrganisationStrict(leave, orgId)
  ) {
    return NextResponse.json(
      { error: "That leave request is outside the active company." },
      { status: 403 }
    );
  }

  const pending = isLeaveRequestPending(leave.status);
  const approved = isLeaveRequestApproved(leave.status);
  if (!pending && !approved) {
    return NextResponse.json(
      { error: "This leave request has already been reviewed." },
      { status: 409 }
    );
  }

  if (pending) {
    const updatedAt = new Date().toISOString();
    let update = await admin
      .from("leave_requests")
      .update({ status: "approved", updated_at: updatedAt })
      .eq("id", requestId)
      .select("id, status")
      .maybeSingle();

    if (update.error && isSupabaseMissingColumnError(update.error)) {
      update = await admin
        .from("leave_requests")
        .update({ status: "approved" })
        .eq("id", requestId)
        .select("id, status")
        .maybeSingle();
    }

    if (update.error) {
      return NextResponse.json({ error: update.error.message }, { status: 500 });
    }

    const updated = update.data as { id?: string; status?: string } | null;
    if (!updated?.id || !isLeaveRequestApproved(updated.status)) {
      return NextResponse.json(
        { error: "Leave request was not updated." },
        { status: 500 }
      );
    }
  }

  const startDate = getLeaveStartDate(leave);
  const endDate = getLeaveEndDate(leave);

  try {
    await syncApprovedLeaveDailyCalendarEvents({
      requestId,
      workerId,
      startDate,
      endDate,
      leaveType: leave.leave_type ? String(leave.leave_type) : null,
      client: admin,
    });
  } catch (error) {
    console.warn("[leave-approve] Calendar sync failed:", error);
  }

  const timesheetResult = await generateTimesheetsForApprovedLeave({
    leaveRequestId: requestId,
    workerId,
    startDate,
    endDate,
    leaveType: leave.leave_type ? String(leave.leave_type) : null,
    projectId: leave.project_id ? String(leave.project_id) : null,
    client: admin,
  });

  const toastMessage = timesheetResult.error
    ? `Leave approved. Timesheets were not created: ${timesheetResult.error}`
    : formatLeaveTimesheetApprovalToast(
        timesheetResult.generated,
        leave.leave_type ? String(leave.leave_type) : null,
        { workerState: worker.state ? String(worker.state) : null }
      );

  return NextResponse.json({
    status: "approved",
    timesheetsGenerated: timesheetResult.generated,
    toastMessage,
  });
}
