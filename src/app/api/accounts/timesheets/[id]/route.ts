export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { resolveRequestAuthUser } from "@/lib/auth-request-user";
import { resolveAccountsTimesheetCallerContext } from "@/lib/accounts-api-auth";
import { updateWorkerTimesheetAdmin } from "@/lib/admin-timesheet-submit";
import { isProjectUuid } from "@/lib/project-resolver";
import type { TimesheetActivitySlot } from "@/lib/timesheet-utils";
import type { TimesheetProject } from "@/lib/timesheet-options";
import {
  isAPlusOrganisationId,
  isOrganisationColumnMissing,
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
  if (!timesheetId || timesheetId.startsWith("leave-preview-") || !isProjectUuid(timesheetId)) {
    return NextResponse.json(
      { error: "A saved timesheet id is required." },
      { status: 400 }
    );
  }

  const initial = await admin
    .from("worker_timesheets")
    .select("id, organisation_id, work_date, worker_id")
    .eq("id", timesheetId)
    .maybeSingle();

  let row = initial.data as Record<string, unknown> | null;
  let loadError = initial.error;

  if (loadError && isOrganisationColumnMissing(loadError.message)) {
    if (!isAPlusOrganisationId(orgId)) {
      return NextResponse.json(
        { error: "Timesheet is outside the active company." },
        { status: 403 }
      );
    }
    const retry = await admin
      .from("worker_timesheets")
      .select("id, work_date, worker_id")
      .eq("id", timesheetId)
      .maybeSingle();
    row = retry.data as Record<string, unknown> | null;
    loadError = retry.error;
  }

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
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const result = await admin.from("worker_timesheets").delete().eq("id", timesheetId);
    if (!result.error) {
      deleteError = null;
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

  return NextResponse.json({
    success: true,
    id: timesheetId,
    workDate: typeof row.work_date === "string" ? row.work_date : null,
  });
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
  if (!timesheetId || timesheetId.startsWith("leave-preview-") || !isProjectUuid(timesheetId)) {
    return NextResponse.json(
      { error: "A saved timesheet id is required." },
      { status: 400 }
    );
  }

  const initial = await admin
    .from("worker_timesheets")
    .select("id, organisation_id, worker_id, worker_trade")
    .eq("id", timesheetId)
    .maybeSingle();

  let row = initial.data as Record<string, unknown> | null;
  let loadError = initial.error;
  if (loadError && isOrganisationColumnMissing(loadError.message)) {
    if (!isAPlusOrganisationId(orgId)) {
      return NextResponse.json(
        { error: "Timesheet is outside the active company." },
        { status: 403 }
      );
    }
    const retry = await admin
      .from("worker_timesheets")
      .select("id, worker_id, worker_trade")
      .eq("id", timesheetId)
      .maybeSingle();
    row = retry.data as Record<string, unknown> | null;
    loadError = retry.error;
  }

  if (loadError) {
    return NextResponse.json({ error: loadError.message }, { status: 400 });
  }
  if (!row?.id || !recordBelongsToOrganisationStrict(row, orgId)) {
    return NextResponse.json(
      { error: "Timesheet was not found in the active company." },
      { status: 404 }
    );
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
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
