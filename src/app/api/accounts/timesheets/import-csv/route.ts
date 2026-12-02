export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { resolveAccountsTimesheetCallerContext } from "@/lib/accounts-api-auth";
import { isProjectUuid } from "@/lib/project-resolver";
import { importTimesheetsFromCsvEntries } from "@/lib/timesheet-csv-import-submit";
import type {
  TimesheetCsvActivityDraft,
  TimesheetCsvImportEntry,
} from "@/lib/timesheet-csv-import";

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readUuid(value: unknown): string | null {
  const raw = readString(value);
  return isProjectUuid(raw) ? raw : null;
}

function parseActivities(raw: unknown): TimesheetCsvActivityDraft[] {
  if (!Array.isArray(raw)) return [];
  const activities: TimesheetCsvActivityDraft[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const startTime = readString(row.startTime ?? row.start_time);
    const endTime = readString(row.endTime ?? row.end_time);
    if (!startTime || !endTime) continue;
    const label = readString(row.label) || "WORKING ON SITE";
    const categoryRaw = readString(row.category).toLowerCase();
    activities.push({
      startTime,
      endTime,
      label,
      category: categoryRaw === "wfh" ? "wfh" : "work",
      durationHours: Math.max(0, readNumber(row.durationHours ?? row.hours, 0)),
    });
  }
  return activities;
}

function parseEntries(raw: unknown): TimesheetCsvImportEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: TimesheetCsvImportEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const workerId = readUuid(row.workerId ?? row.worker_id);
    const workDate = readString(row.workDate ?? row.work_date).slice(0, 10);
    const startTime = readString(row.startTime ?? row.start_time);
    const endTime = readString(row.endTime ?? row.end_time);
    if (!workerId || !workDate || !startTime || !endTime) continue;
    entries.push({
      workerId,
      workerName: readString(row.workerName ?? row.worker_name) || null,
      workDate,
      startTime,
      endTime,
      breakMinutes: Math.max(0, Math.round(readNumber(row.breakMinutes ?? row.break_minutes, 0))),
      activities: parseActivities(row.activities),
      notes: readString(row.notes) || null,
    });
  }
  return entries;
}

export async function POST(req: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: "Server configuration error." },
      { status: 500 }
    );
  }

  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
    }

    const admin = createSupabaseAdminClient();
    const caller = await resolveAccountsTimesheetCallerContext(admin, user);

    if (
      !caller.canManage &&
      caller.securityRole !== "project_team" &&
      caller.accountsAccessRole !== "full_access"
    ) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    const raw = body as Record<string, unknown>;
    const entries = parseEntries(raw.entries);
    const disregardedCount = Math.max(0, Math.round(readNumber(raw.disregardedCount, 0)));
    const overwriteExisting = Boolean(raw.overwriteExisting);

    if (entries.length === 0 && disregardedCount === 0) {
      return NextResponse.json(
        { error: "No timesheets to import." },
        { status: 400 }
      );
    }

    const result = await importTimesheetsFromCsvEntries({
      client: admin,
      entries,
      disregardedCount,
      overwriteExisting,
      approvedBy: user.id,
      approvedByName: caller.approverName,
    });

    if (result.error) {
      console.error("[timesheet-csv-import] API import error:", result.error, {
        entryCount: entries.length,
        imported: result.imported,
        duplicatesSkipped: result.duplicatesSkipped,
      });
      return NextResponse.json(
        {
          error: result.error,
          imported: result.imported,
          duplicatesSkipped: result.duplicatesSkipped,
          disregarded: result.disregarded,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      imported: result.imported,
      duplicatesSkipped: result.duplicatesSkipped,
      disregarded: result.disregarded,
    });
  } catch (cause) {
    console.error("[timesheet-csv-import] API unexpected failure:", cause);
    const message =
      cause instanceof Error && cause.message.trim()
        ? cause.message
        : "Failed to import timesheets.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
