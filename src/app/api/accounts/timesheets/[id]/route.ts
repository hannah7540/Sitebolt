export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { resolveRequestAuthUser } from "@/lib/auth-request-user";
import { resolveAccountsTimesheetCallerContext } from "@/lib/accounts-api-auth";
import {
  submitApprovedTimesheetAdmin,
  updateWorkerTimesheetAdmin,
} from "@/lib/admin-timesheet-submit";
import { deleteCalendarLeaveItem } from "@/lib/calendar-leave-item-delete";
import { isProjectUuid } from "@/lib/project-resolver";
import { toTimesheetDateKey, type TimesheetActivitySlot } from "@/lib/timesheet-utils";
import type { TimesheetProject } from "@/lib/timesheet-options";
import {
  recordBelongsToOrganisationStrict,
  resolveActiveOrganisationIdFromRequest,
} from "@/lib/tenant-scope";

const CHILD_TABLES = [
  "timesheet_line_items",
  "timesheet_breaks",
  "timesheet_allowances",
  "timesheet_attachments",
  "worker_timesheet_entries",
  "worker_timesheet_line_items",
  "worker_timesheet_breaks",
  "worker_timesheet_allowances",
  "worker_timesheet_attachments",
] as const;

const CHILD_COLUMNS = [
  "timesheet_id",
  "worker_timesheet_id",
  "worker_timesheets_id",
] as const;

function parseLeavePreviewId(
  id: string
): { leaveRequestId: string; workDate: string } | null {
  const prefix = "leave-preview-";
  if (!id.startsWith(prefix)) return null;
  const rest = id.slice(prefix.length);
  const leaveRequestId = rest.slice(0, 36);
  const workDate = rest.slice(37);
  if (!isProjectUuid(leaveRequestId) || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
    return null;
  }
  return { leaveRequestId, workDate };
}

function isMissingSchemaError(message: string): boolean {
  return /does not exist|schema cache|could not find the|relation .* does not exist/i.test(
    message
  );
}

function isForeignKeyError(message: string): boolean {
  return /foreign key|violates foreign key|still referenced/i.test(message);
}

function referencedTableFromError(message: string): string | null {
  const match =
    message.match(/on table "([^"]+)"/i) ??
    message.match(/from table "([^"]+)"/i) ??
    message.match(/referenced from table "([^"]+)"/i);
  const table = match?.[1]?.trim();
  if (!table || table === "worker_timesheets") return null;
  return table.replace(/^public\./, "");
}

async function deleteChildRows(
  admin: SupabaseClient,
  table: string,
  timesheetId: string
): Promise<string | null> {
  for (const column of CHILD_COLUMNS) {
    const { error } = await admin.from(table).delete().eq(column, timesheetId);
    if (!error) continue;
    if (isMissingSchemaError(error.message)) continue;
    return error.message;
  }
  return null;
}

async function clearDependentRows(
  admin: SupabaseClient,
  timesheetId: string
): Promise<string | null> {
  for (const table of CHILD_TABLES) {
    const error = await deleteChildRows(admin, table, timesheetId);
    if (error) return error;
  }
  return null;
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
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
      { error: "Not authorized to delete timesheets." },
      { status: 403 }
    );
  }

  const orgId = resolveActiveOrganisationIdFromRequest(req);
  if (!orgId) {
    return NextResponse.json(
      { error: "Select a company before deleting a timesheet." },
      { status: 400 }
    );
  }

  const { id: rawId } = await context.params;
  const timesheetId = rawId?.trim() ?? "";
  const preview = parseLeavePreviewId(timesheetId);
  if (preview) {
    const requestLookup = await admin
      .from("leave_requests")
      .select("*")
      .eq("id", preview.leaveRequestId)
      .maybeSingle();
    if (requestLookup.error || !requestLookup.data) {
      return NextResponse.json(
        { error: requestLookup.error?.message ?? "Leave request not found." },
        { status: 404 }
      );
    }
    const request = requestLookup.data as Record<string, unknown>;
    const workerId = String(request.worker_id ?? "");
    const workerLookup = await admin
      .from("workers")
      .select("*")
      .eq("id", workerId)
      .maybeSingle();
    if (
      workerLookup.error ||
      !workerLookup.data ||
      !recordBelongsToOrganisationStrict(workerLookup.data, orgId)
    ) {
      return NextResponse.json(
        { error: "Timesheet was not found in the active company." },
        { status: 404 }
      );
    }
    const removed = await deleteCalendarLeaveItem(admin, {
      workerId,
      workDate: preview.workDate,
      leaveRequestId: preview.leaveRequestId,
      leaveType: typeof request.leave_type === "string" ? request.leave_type : null,
    });
    if (removed.error) {
      return NextResponse.json({ error: removed.error }, { status: 400 });
    }
    const stillThere = await leaveDayStillVisible(admin, {
      workerId,
      workDate: preview.workDate,
      leaveRequestId: preview.leaveRequestId,
    });
    if (stillThere) {
      return NextResponse.json(
        {
          error:
            "The leave entry was not removed, so the timesheet is still on the list.",
        },
        { status: 400 }
      );
    }
    return NextResponse.json({
      success: true,
      id: timesheetId,
      workDate: preview.workDate,
    });
  }

  if (!timesheetId || !isProjectUuid(timesheetId)) {
    return NextResponse.json(
      { error: "A saved timesheet id is required." },
      { status: 400 }
    );
  }

  const initial = await admin
    .from("worker_timesheets")
    .select("*")
    .eq("id", timesheetId)
    .maybeSingle();

  const row = initial.data as Record<string, unknown> | null;
  const loadError = initial.error;

  if (loadError) {
    return NextResponse.json({ error: loadError.message }, { status: 400 });
  }

  if (!row?.id || !recordBelongsToOrganisationStrict(row, orgId)) {
    return NextResponse.json(
      { error: "Timesheet was not found in the active company." },
      { status: 404 }
    );
  }

  const childError = await clearDependentRows(admin, timesheetId);
  if (childError) {
    return NextResponse.json({ error: childError }, { status: 400 });
  }

  let deleteError: { message: string } | null = null;
  let deletedCount = 0;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const result = await admin
      .from("worker_timesheets")
      .delete()
      .eq("id", timesheetId)
      .select("id");
    if (!result.error) {
      deleteError = null;
      deletedCount = result.data?.length ?? 0;
      break;
    }
    deleteError = result.error;
    if (!isForeignKeyError(result.error.message)) break;

    const table = referencedTableFromError(result.error.message);
    if (!table) break;
    const unlinkError = await deleteChildRows(admin, table, timesheetId);
    if (unlinkError) {
      return NextResponse.json({ error: unlinkError }, { status: 400 });
    }
  }

  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 400 });
  }

  if (deletedCount < 1) {
    return NextResponse.json(
      { error: "Timesheet was not deleted." },
      { status: 400 }
    );
  }

  const workDate = toTimesheetDateKey(row.work_date == null ? "" : String(row.work_date));
  const workerId = String(row.worker_id ?? "");
  const leaveRequestId =
    typeof row.leave_request_id === "string" ? row.leave_request_id.trim() : "";
  const notes = typeof row.notes === "string" ? row.notes : "";
  const linkedLeave =
    isProjectUuid(leaveRequestId) || notes.toLowerCase().includes("auto-generated");

  if (linkedLeave && workerId && workDate) {
    const linked = await deleteCalendarLeaveItem(admin, {
      workerId,
      workDate,
      leaveRequestId: isProjectUuid(leaveRequestId) ? leaveRequestId : null,
      leaveType: notes.split(" - ")[0]?.trim() || null,
    });
    if (linked.error) {
      return NextResponse.json({ error: linked.error }, { status: 400 });
    }
    if (isProjectUuid(leaveRequestId)) {
      const stillThere = await leaveDayStillVisible(admin, {
        workerId,
        workDate,
        leaveRequestId,
      });
      if (stillThere) {
        return NextResponse.json(
          {
            error:
              "The linked leave entry was not removed, so the timesheet would reappear.",
          },
          { status: 400 }
        );
      }
    }
  }

  return NextResponse.json({
    success: true,
    id: timesheetId,
    workDate: workDate || null,
  });
}

async function leaveDayStillVisible(
  admin: SupabaseClient,
  input: { workerId: string; workDate: string; leaveRequestId: string }
): Promise<boolean> {
  const request = await admin
    .from("leave_requests")
    .select("*")
    .eq("id", input.leaveRequestId)
    .maybeSingle();
  if (request.error) return true;
  if (request.data && spanCoversDate(request.data as Record<string, unknown>, input.workDate)) {
    return true;
  }

  const events = await admin
    .from("worker_calendar_events")
    .select("*")
    .eq("worker_id", input.workerId)
    .eq("leave_request_id", input.leaveRequestId);
  if (events.error) return false;
  return ((events.data ?? []) as Record<string, unknown>[]).some((row) =>
    spanCoversDate(row, input.workDate)
  );
}

function spanCoversDate(row: Record<string, unknown>, workDate: string): boolean {
  const start = toTimesheetDateKey(String(row.start_date ?? row.first_date ?? ""));
  const end = toTimesheetDateKey(String(row.end_date ?? row.last_date ?? "")) || start;
  return Boolean(start && end && start <= workDate && end >= workDate);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readActivities(raw: unknown): TimesheetActivitySlot[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const startTime = readString(row.startTime ?? row.start_time) || "06:30";
    const endTime = readString(row.endTime ?? row.end_time) || "14:30";
    return [
      {
        id: readString(row.id) || `activity-${startTime}`,
        startTime,
        endTime,
        label: readString(row.label) || "WORKING ON SITE",
        category: readString(row.category) || "work",
        durationMode:
          row.durationMode === "full_day" || row.duration_mode === "full_day"
            ? "full_day"
            : "partial",
        hours: Number(row.hours) || undefined,
      } as TimesheetActivitySlot,
    ];
  });
}

function readProject(raw: unknown): TimesheetProject | null {
  if (!raw || typeof raw !== "object") return null;
  const project = raw as Record<string, unknown>;
  const id = readString(project.id);
  if (!isProjectUuid(id)) return null;
  return {
    id,
    client: readString(project.client),
    project: readString(project.project),
    address: readString(project.address),
  };
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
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
      { error: "Not authorized to update timesheets." },
      { status: 403 }
    );
  }

  const orgId = resolveActiveOrganisationIdFromRequest(req);
  if (!orgId) {
    return NextResponse.json(
      { error: "Select a company before updating a timesheet." },
      { status: 400 }
    );
  }

  const { id: rawId } = await context.params;
  const timesheetId = rawId?.trim() ?? "";
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const preview = parseLeavePreviewId(timesheetId);
  if (preview) {
    const requestLookup = await admin
      .from("leave_requests")
      .select("*")
      .eq("id", preview.leaveRequestId)
      .maybeSingle();
    if (requestLookup.error || !requestLookup.data) {
      return NextResponse.json(
        { error: requestLookup.error?.message ?? "Leave request not found." },
        { status: 404 }
      );
    }
    const request = requestLookup.data as Record<string, unknown>;
    const workerId = String(request.worker_id ?? "");
    const workerLookup = await admin
      .from("workers")
      .select("*")
      .eq("id", workerId)
      .maybeSingle();
    if (
      workerLookup.error ||
      !workerLookup.data ||
      !recordBelongsToOrganisationStrict(workerLookup.data, orgId)
    ) {
      return NextResponse.json(
        { error: "Timesheet was not found in the active company." },
        { status: 404 }
      );
    }
    const worker = workerLookup.data as Record<string, unknown>;
    const created = await submitApprovedTimesheetAdmin(admin, {
      workerId,
      workerName: readString(request.worker_name) || null,
      workDate: readString(body.workDate) || preview.workDate,
      projectId: readString(body.projectId) || null,
      timesheetProject: readProject(body.timesheetProject),
      workerTrade: readString(body.workerTrade) || null,
      activities: readActivities(body.activities),
      breakMinutes: Number(body.breakMinutes) || 0,
      notes: readString(body.notes) || null,
      workerState:
        readString(body.workerState) || readString(worker.state) || null,
      approvedBy: user.id,
      createdBy: user.id,
      submittedByAdmin: true,
    });
    if (created.error || !created.data) {
      return NextResponse.json(
        { error: created.error ?? "Failed to save timesheet." },
        { status: 400 }
      );
    }
    return NextResponse.json({ success: true, timesheet: created.data });
  }

  if (!timesheetId || !isProjectUuid(timesheetId)) {
    return NextResponse.json(
      { error: "A saved timesheet id is required." },
      { status: 400 }
    );
  }

  const initial = await admin
    .from("worker_timesheets")
    .select("*")
    .eq("id", timesheetId)
    .maybeSingle();

  const row = initial.data as Record<string, unknown> | null;
  const loadError = initial.error;

  if (loadError) {
    return NextResponse.json({ error: loadError.message }, { status: 400 });
  }
  if (!row?.id || !recordBelongsToOrganisationStrict(row, orgId)) {
    return NextResponse.json(
      { error: "Timesheet was not found in the active company." },
      { status: 404 }
    );
  }

  const workerId = readString(row.worker_id);
  const overtimeRaw = Number(body.overtimeHours);
  const result = await updateWorkerTimesheetAdmin(admin, timesheetId, {
    workerId,
    workDate: readString(body.workDate),
    projectId: readString(body.projectId) || null,
    timesheetProject: readProject(body.timesheetProject),
    workerTrade:
      readString(body.workerTrade) || readString(row.worker_trade) || null,
    activities: readActivities(body.activities),
    breakMinutes: Number(body.breakMinutes) || 0,
    notes: readString(body.notes) || null,
    workerState: readString(body.workerState) || null,
    overtimeHours: Number.isFinite(overtimeRaw) ? overtimeRaw : null,
  });

  if (result.error || !result.data) {
    return NextResponse.json(
      { error: result.error ?? "Failed to update timesheet." },
      { status: 400 }
    );
  }

  return NextResponse.json({ success: true, timesheet: result.data });
}
