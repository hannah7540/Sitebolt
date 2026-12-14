export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

import { NextResponse } from "next/server";
import { resolveRequestAuthUser } from "@/lib/auth-request-user";
import { fetchAccountsCallerWorkerRow } from "@/lib/accounts-api-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import {
  commitOwnedWorkerTimesheet,
  listOwnedTimesheetsForDate,
} from "@/lib/timesheet-entries";
import type { TimesheetActivitySlot } from "@/lib/timesheet-utils";
import { toTimesheetDateKey } from "@/lib/timesheet-utils";
import {
  timesheetDayRole,
  workerTimesheetStatusLine,
} from "@/lib/worker-timesheet-day";

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function GET(req: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: "Server configuration error." }, { status: 500 });
  }

  const user = await resolveRequestAuthUser(req);
  if (!user) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  const worker = await fetchAccountsCallerWorkerRow(admin, user);
  if (!worker?.id) {
    return NextResponse.json({ error: "Worker profile was not found." }, { status: 403 });
  }

  const workDate = toTimesheetDateKey(new URL(req.url).searchParams.get("workDate"));
  if (!workDate) {
    return NextResponse.json({ error: "A valid timesheet date is required." }, { status: 400 });
  }

  const listed = await listOwnedTimesheetsForDate(admin, worker.id, workDate);
  if (listed.error) {
    return NextResponse.json({ error: listed.error }, { status: 400 });
  }

  return NextResponse.json({
    timesheets: listed.rows.map((row) => ({
      ...row,
      dayRole: timesheetDayRole(row),
      statusLabel: workerTimesheetStatusLine({
        status: row.status,
        is_draft: row.is_draft,
        enteredByAdmin: row.enteredByAdmin,
      }),
    })),
  });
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
  const worker = await fetchAccountsCallerWorkerRow(admin, user);
  if (!worker?.id) {
    return NextResponse.json({ error: "Worker profile was not found." }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.payload !== "object" || !body.payload) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const requestedWorkerId = readString(body.workerId);
  if (requestedWorkerId && requestedWorkerId !== worker.id) {
    return NextResponse.json(
      { error: "You can only save your own timesheet." },
      { status: 403 }
    );
  }

  const workDate = toTimesheetDateKey(readString(body.workDate));
  if (!workDate) {
    return NextResponse.json({ error: "A valid timesheet date is required." }, { status: 400 });
  }

  const activities = Array.isArray(body.activities)
    ? (body.activities as TimesheetActivitySlot[])
    : [];
  const existingId = readString(body.existingId) || null;
  const result = await commitOwnedWorkerTimesheet(admin, {
    workerId: worker.id,
    workDate,
    existingId,
    activities,
    notes: readString(body.notes) || null,
    dailyTotalHours: Number(body.dailyTotalHours) || 0,
    payload: body.payload as Record<string, unknown>,
  });

  if (result.error || !result.data) {
    return NextResponse.json(
      { error: result.error ?? "Failed to save timesheet." },
      { status: 400 }
    );
  }

  return NextResponse.json({ success: true, timesheet: result.data });
}
