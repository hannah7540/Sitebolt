import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { MINOR_WORKS_PROJECT_NAME } from "@/lib/leave-project-resolution";
import { sanitizeTimesheetActivityCategory } from "@/lib/admin-timesheet-submit";
import { isProjectUuid } from "@/lib/project-resolver";
import {
  formatSupabaseErrorMessage,
  isSupabaseMissingColumnError,
  isSupabaseSchemaOrConstraintError,
  toSupabaseRequestError,
} from "@/lib/supabase-errors";
import {
  calculateDailyTotalsFromSlots,
  type TimesheetActivitySlot,
} from "@/lib/timesheet-utils";
import type { TimesheetCsvImportEntry } from "@/lib/timesheet-csv-import";
import { getWorkerDisplayName } from "@/lib/worker-utils";
import { hasWorkLineItems } from "@/lib/timesheet-line-items";
import { isWeekendIso } from "@/lib/scheduler-utils";

const INSERT_CHUNK_SIZE = 100;
const WORKER_ID_CHUNK = 200;

export type TimesheetCsvImportResult = {
  imported: number;
  duplicatesSkipped: number;
  disregarded: number;
  error: string | null;
};

type WorkerProjectRow = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  worker_name?: string | null;
  email?: string | null;
  state?: string | null;
  assigned_project_id?: string | null;
  assigned_project_ids?: string[] | null;
  project_id?: string | null;
  assigned_project_name?: string | null;
  project_name?: string | null;
};

function asUuid(value: string | null | undefined): string | null {
  const trimmed = value?.trim() || "";
  return isProjectUuid(trimmed) ? trimmed : null;
}

function formatDateOnly(value: string): string {
  return String(value ?? "").trim().slice(0, 10);
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort();
}

function stripUndefined(row: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value !== undefined) next[key] = value;
  }
  return next;
}

function omitFields(
  row: Record<string, unknown>,
  keys: string[]
): Record<string, unknown> {
  const next = { ...row };
  for (const key of keys) delete next[key];
  return next;
}

function formatImportError(
  error: PostgrestError | { message: string } | string | null | undefined,
  fallback: string
): string {
  return formatSupabaseErrorMessage(toSupabaseRequestError(error), fallback);
}

async function ensureMinorWorksProjectAdmin(
  client: SupabaseClient
): Promise<{ projectId: string | null; projectName: string; error: string | null }> {
  const byName = await client
    .from("projects")
    .select("id, project_name")
    .ilike("project_name", "%minor%work%")
    .limit(5);

  if (!byName.error) {
    for (const row of byName.data ?? []) {
      const id = asUuid(String((row as { id?: string }).id ?? ""));
      if (!id) continue;
      const name =
        String((row as { project_name?: string }).project_name ?? "").trim() ||
        MINOR_WORKS_PROJECT_NAME;
      return { projectId: id, projectName: name, error: null };
    }
  }

  const bySlug = await client
    .from("projects")
    .select("id, project_name, slug")
    .ilike("slug", "%minor%work%")
    .limit(5);

  if (!bySlug.error) {
    for (const row of bySlug.data ?? []) {
      const id = asUuid(String((row as { id?: string }).id ?? ""));
      if (!id) continue;
      const name =
        String((row as { project_name?: string }).project_name ?? "").trim() ||
        MINOR_WORKS_PROJECT_NAME;
      return { projectId: id, projectName: name, error: null };
    }
  }

  return {
    projectId: null,
    projectName: MINOR_WORKS_PROJECT_NAME,
    error: formatImportError(
      byName.error ?? bySlug.error,
      "Minor Works project was not found. Create a Minor Works project before importing."
    ),
  };
}

async function fetchWorkersByIds(
  client: SupabaseClient,
  workerIds: string[]
): Promise<Map<string, WorkerProjectRow>> {
  const map = new Map<string, WorkerProjectRow>();
  const ids = uniqueSorted(workerIds);
  const fullSelect =
    "id, first_name, last_name, full_name, worker_name, email, state, assigned_project_id, assigned_project_ids, project_id, assigned_project_name, project_name";
  const slimSelect =
    "id, first_name, last_name, full_name, worker_name, email, state, assigned_project_id, project_id, assigned_project_name, project_name";

  for (let i = 0; i < ids.length; i += WORKER_ID_CHUNK) {
    const chunk = ids.slice(i, i + WORKER_ID_CHUNK);
    const first = await client.from("workers").select(fullSelect).in("id", chunk);
    let rows: WorkerProjectRow[] = [];
    let error = first.error;

    if (!error) {
      rows = (first.data ?? []) as WorkerProjectRow[];
    } else if (isSupabaseMissingColumnError(error)) {
      const retry = await client.from("workers").select(slimSelect).in("id", chunk);
      error = retry.error;
      if (!error) {
        rows = (retry.data ?? []) as WorkerProjectRow[];
      }
    }

    if (error) {
      throw new Error(
        formatImportError(error, "Failed to load workers for CSV timesheet import.")
      );
    }

    for (const worker of rows) {
      if (worker.id) map.set(worker.id, worker);
    }
  }
  return map;
}

async function fetchProjectNamesByIds(
  client: SupabaseClient,
  projectIds: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ids = uniqueSorted(projectIds.map((id) => asUuid(id) ?? "").filter(Boolean));
  if (ids.length === 0) return map;

  for (let i = 0; i < ids.length; i += WORKER_ID_CHUNK) {
    const chunk = ids.slice(i, i + WORKER_ID_CHUNK);
    const { data, error } = await client
      .from("projects")
      .select("id, project_name, name")
      .in("id", chunk);

    if (error && isSupabaseMissingColumnError(error)) {
      const retry = await client
        .from("projects")
        .select("id, project_name")
        .in("id", chunk);
      if (retry.error) continue;
      for (const row of retry.data ?? []) {
        const id = asUuid(String((row as { id?: string }).id ?? ""));
        const name = String((row as { project_name?: string }).project_name ?? "").trim();
        if (id && name) map.set(id, name);
      }
      continue;
    }

    if (error) continue;
    for (const row of data ?? []) {
      const id = asUuid(String((row as { id?: string }).id ?? ""));
      const name = String(
        (row as { project_name?: string; name?: string }).project_name ??
          (row as { name?: string }).name ??
          ""
      ).trim();
      if (id && name) map.set(id, name);
    }
  }

  return map;
}

async function fetchExistingTimesheetKeys(
  client: SupabaseClient,
  workerIds: string[],
  startDate: string,
  endDate: string
): Promise<Set<string>> {
  const keys = new Set<string>();
  const ids = uniqueSorted(workerIds);
  if (ids.length === 0 || !startDate || !endDate) return keys;

  for (let i = 0; i < ids.length; i += WORKER_ID_CHUNK) {
    const chunk = ids.slice(i, i + WORKER_ID_CHUNK);
    const { data, error } = await client
      .from("worker_timesheets")
      .select("worker_id, work_date")
      .in("worker_id", chunk)
      .gte("work_date", startDate)
      .lte("work_date", endDate);

    if (error) {
      throw new Error(
        formatImportError(error, "Failed to check existing worker_timesheets rows.")
      );
    }

    for (const row of data ?? []) {
      const workerId = String((row as { worker_id?: string }).worker_id ?? "").trim();
      const workDate = formatDateOnly(
        String((row as { work_date?: string }).work_date ?? "")
      );
      if (workerId && workDate) keys.add(`${workerId}_${workDate}`);
    }
  }

  return keys;
}

function resolveWorkerProject(
  worker: WorkerProjectRow | undefined,
  minorWorks: { projectId: string | null; projectName: string },
  projectNames: Map<string, string>
): { projectId: string; projectName: string } {
  const fromId =
    asUuid(worker?.assigned_project_id) ||
    asUuid(worker?.project_id) ||
    (Array.isArray(worker?.assigned_project_ids)
      ? worker?.assigned_project_ids
          .map((id) => asUuid(id))
          .find((id): id is string => Boolean(id))
      : null) ||
    null;

  if (fromId) {
    return {
      projectId: fromId,
      projectName:
        worker?.assigned_project_name?.trim() ||
        worker?.project_name?.trim() ||
        projectNames.get(fromId) ||
        MINOR_WORKS_PROJECT_NAME,
    };
  }

  if (!minorWorks.projectId) {
    throw new Error(
      "Could not resolve Minor Works project for workers without an assigned project."
    );
  }

  return {
    projectId: minorWorks.projectId,
    projectName: minorWorks.projectName || MINOR_WORKS_PROJECT_NAME,
  };
}

function buildActivitySlots(entry: TimesheetCsvImportEntry): TimesheetActivitySlot[] {
  if (entry.activities.length > 0) {
    return entry.activities.map((activity, index) => ({
      id: `csv-${entry.workDate}-${index}-${activity.startTime}`,
      startTime: activity.startTime,
      endTime: activity.endTime,
      label: activity.label || "WORKING ON SITE",
      category: sanitizeTimesheetActivityCategory(activity.category || activity.label),
      durationMode: "partial" as const,
      hours: activity.durationHours,
    }));
  }

  return [
    {
      id: `csv-${entry.workDate}-${entry.startTime}`,
      startTime: entry.startTime,
      endTime: entry.endTime,
      label: "WORKING ON SITE",
      category: "work",
      durationMode: "partial",
    },
  ];
}

function resolveTotals(entry: TimesheetCsvImportEntry, activities: TimesheetActivitySlot[]) {
  const base = calculateDailyTotalsFromSlots(activities, []);
  const breakMinutes = Math.max(0, Math.round(entry.breakMinutes || 0));
  const breakHours = Math.round((breakMinutes / 60) * 100) / 100;
  const workHours = Math.max(
    0,
    Math.round((base.grossWorkHours - breakHours) * 100) / 100
  );
  return {
    breakMinutes,
    breakHours,
    workHours,
    grossWorkHours: base.grossWorkHours,
    dailyTotalHours: Math.max(
      0,
      Math.round((base.grossWorkHours + base.leaveHours) * 100) / 100
    ),
  };
}

function buildTimesheetPayload(input: {
  entry: TimesheetCsvImportEntry;
  worker: WorkerProjectRow | undefined;
  project: { projectId: string; projectName: string };
  approvedBy: string | null;
  approvedByName: string | null;
}): Record<string, unknown> {
  const activities = buildActivitySlots(input.entry);
  const totals = resolveTotals(input.entry, activities);
  const now = new Date().toISOString();
  const first = activities[0];
  const last = activities[activities.length - 1];
  const workerName =
    input.entry.workerName?.trim() ||
    (input.worker ? getWorkerDisplayName(input.worker) : null);

  return stripUndefined({
    worker_id: input.entry.workerId,
    work_date: formatDateOnly(input.entry.workDate),
    project_id: asUuid(input.project.projectId),
    project_name: input.project.projectName,
    worker_trade: null,
    start_time: first?.startTime || input.entry.startTime || "06:30",
    finish_time: last?.endTime || input.entry.endTime || "14:30",
    break_minutes: totals.breakMinutes,
    total_hours: totals.dailyTotalHours,
    work_hours: totals.workHours,
    break_hours: totals.breakHours,
    daily_total_hours: totals.dailyTotalHours,
    activities: activities.map((row) => ({
      id: row.id,
      start_time: row.startTime,
      end_time: row.endTime,
      label: row.label,
      category: sanitizeTimesheetActivityCategory(row.category),
      duration_mode: row.durationMode ?? "partial",
      hours: row.hours ?? null,
    })),
    breaks: [],
    notes: input.entry.notes?.trim() || null,
    signature_url: null,
    is_draft: false,
    status: "approved",
    submitted_at: now,
    approved_at: now,
    approved_by: asUuid(input.approvedBy),
    overtime_hours: 0,
    myob_export_status: "not_exported",
    form_metadata: {
      submitted_by_admin: true,
      approved_by_admin: true,
      csv_import: true,
      approved_by_name: input.approvedByName,
      worker_name: workerName,
    },
    updated_at: now,
  });
}

function buildPayloadFallbacks(full: Record<string, unknown>): Record<string, unknown>[] {
  const withoutApprovedBy = omitFields(full, ["approved_by"]);
  const withoutMetadata = omitFields(full, [
    "form_metadata",
    "overtime_hours",
    "myob_export_status",
    "signature_url",
    "worker_trade",
    "approved_by",
  ]);
  const withoutExtendedHours = omitFields(withoutMetadata, [
    "work_hours",
    "break_hours",
    "daily_total_hours",
    "activities",
    "breaks",
    "is_draft",
    "submitted_at",
    "approved_at",
  ]);
  const withoutProjectId = omitFields(withoutExtendedHours, ["project_id"]);
  const legacy = stripUndefined({
    worker_id: full.worker_id,
    work_date: full.work_date,
    project_id: full.project_id,
    project_name: full.project_name,
    start_time: full.start_time,
    finish_time: full.finish_time,
    break_minutes: full.break_minutes,
    total_hours: full.total_hours,
    notes: full.notes,
    status: full.status,
    updated_at: full.updated_at,
  });

  return [
    full,
    withoutApprovedBy,
    withoutMetadata,
    withoutExtendedHours,
    withoutProjectId,
    legacy,
    omitFields(legacy, ["project_id"]),
  ];
}

async function insertTimesheetChunk(
  client: SupabaseClient,
  rows: Record<string, unknown>[]
): Promise<{ inserted: number; error: string | null }> {
  if (rows.length === 0) return { inserted: 0, error: null };

  const attempts = buildPayloadFallbacks(rows[0]).map((_, attemptIndex) =>
    rows.map((row) => buildPayloadFallbacks(row)[attemptIndex]).filter(Boolean)
  );

  let lastError: PostgrestError | null = null;

  for (const attempt of attempts) {
    if (attempt.length === 0) continue;
    const { data, error } = await client
      .from("worker_timesheets")
      .insert(attempt)
      .select("id");

    if (!error) {
      return { inserted: data?.length ?? attempt.length, error: null };
    }

    lastError = error;
    console.error("[timesheet-csv-import] worker_timesheets insert failed:", {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint,
      sampleRow: attempt[0],
    });

    if (!isSupabaseSchemaOrConstraintError(error) && !isSupabaseMissingColumnError(error)) {
      // FK / check / unique — try next slimmer payload only when schema-related;
      // still retry fallbacks for FK on approved_by / project_id.
      if (
        !/approved_by|project_id|foreign key|duplicate|unique|check/i.test(
          error.message || ""
        )
      ) {
        break;
      }
    }
  }

  return {
    inserted: 0,
    error: formatImportError(
      lastError,
      "Failed to insert worker_timesheets rows from CSV import."
    ),
  };
}

/**
 * Import approved timesheets from pre-matched CSV day entries.
 * Uses each worker's assigned_project_id, falling back to Minor Works.
 * Inserts with the same column shape as Accounts / leave timesheet writers.
 */
export async function importTimesheetsFromCsvEntries(input: {
  client: SupabaseClient;
  entries: TimesheetCsvImportEntry[];
  disregardedCount: number;
  overwriteExisting?: boolean;
  approvedBy: string;
  approvedByName?: string | null;
}): Promise<TimesheetCsvImportResult> {
  const entries = Array.isArray(input.entries) ? input.entries.filter(Boolean) : [];
  const disregarded = Math.max(0, Math.round(input.disregardedCount || 0));

  if (entries.length === 0) {
    return {
      imported: 0,
      duplicatesSkipped: 0,
      disregarded,
      error: null,
    };
  }

  try {
    const workerIds = uniqueSorted(entries.map((entry) => entry.workerId));
    const workDates = uniqueSorted(
      entries.map((entry) => formatDateOnly(entry.workDate))
    );
    const startDate = workDates[0];
    const endDate = workDates[workDates.length - 1];

    const [workersById, existingKeys, minorWorks] = await Promise.all([
      fetchWorkersByIds(input.client, workerIds),
      fetchExistingTimesheetKeys(input.client, workerIds, startDate, endDate),
      ensureMinorWorksProjectAdmin(input.client),
    ]);

    if (minorWorks.error && !minorWorks.projectId) {
      return {
        imported: 0,
        duplicatesSkipped: 0,
        disregarded,
        error: minorWorks.error,
      };
    }

    const assignedProjectIds = [
      ...workersById.values(),
    ]
      .map(
        (worker) =>
          asUuid(worker.assigned_project_id) ||
          asUuid(worker.project_id) ||
          null
      )
      .filter((id): id is string => Boolean(id));
    const projectNames = await fetchProjectNamesByIds(
      input.client,
      assignedProjectIds
    );

    const overwrite = Boolean(input.overwriteExisting);
    const toInsert: TimesheetCsvImportEntry[] = [];
    let duplicatesSkipped = 0;

    for (const entry of entries) {
      const key = `${entry.workerId}_${formatDateOnly(entry.workDate)}`;
      if (!overwrite && existingKeys.has(key)) {
        duplicatesSkipped += 1;
        continue;
      }
      toInsert.push(entry);
    }

    if (toInsert.length === 0) {
      return {
        imported: 0,
        duplicatesSkipped,
        disregarded,
        error: null,
      };
    }

    if (overwrite) {
      const deleteIds = uniqueSorted(
        toInsert
          .filter((entry) =>
            existingKeys.has(`${entry.workerId}_${formatDateOnly(entry.workDate)}`)
          )
          .map((entry) => entry.workerId)
      );
      if (deleteIds.length > 0) {
        for (let i = 0; i < deleteIds.length; i += WORKER_ID_CHUNK) {
          const chunk = deleteIds.slice(i, i + WORKER_ID_CHUNK);
          const dates = uniqueSorted(
            toInsert
              .filter((entry) => chunk.includes(entry.workerId))
              .map((entry) => formatDateOnly(entry.workDate))
          );
          const { error } = await input.client
            .from("worker_timesheets")
            .delete()
            .in("worker_id", chunk)
            .in("work_date", dates);
          if (error) {
            return {
              imported: 0,
              duplicatesSkipped,
              disregarded,
              error: formatImportError(
                error,
                "Failed to overwrite existing worker_timesheets rows."
              ),
            };
          }
        }
      }
    }

    const payloads: Record<string, unknown>[] = [];
    let weekendLeaveSkipped = 0;
    for (const entry of toInsert) {
      const worker = workersById.get(entry.workerId);
      const project = resolveWorkerProject(worker, minorWorks, projectNames);
      const activities = buildActivitySlots(entry);
      if (isWeekendIso(entry.workDate) && !hasWorkLineItems(activities)) {
        weekendLeaveSkipped += 1;
        continue;
      }
      const totals = resolveTotals(entry, activities);
      if (totals.dailyTotalHours <= 0) {
        return {
          imported: 0,
          duplicatesSkipped,
          disregarded,
          error: `Daily total must be greater than 0 hours for ${entry.workerName || entry.workerId} on ${entry.workDate}.`,
        };
      }
      payloads.push(
        buildTimesheetPayload({
          entry,
          worker,
          project,
          approvedBy: input.approvedBy,
          approvedByName: input.approvedByName ?? null,
        })
      );
    }

    let imported = 0;
    for (let i = 0; i < payloads.length; i += INSERT_CHUNK_SIZE) {
      const chunk = payloads.slice(i, i + INSERT_CHUNK_SIZE);
      const result = await insertTimesheetChunk(input.client, chunk);
      if (result.error) {
        console.error("[timesheet-csv-import] chunk failed:", {
          chunkStart: i,
          chunkSize: chunk.length,
          sampleRow: chunk[0],
          error: result.error,
        });
        return {
          imported,
          duplicatesSkipped,
          disregarded,
          error: result.error,
        };
      }
      imported += result.inserted;
    }

    return {
      imported,
      duplicatesSkipped,
      disregarded: disregarded + weekendLeaveSkipped,
      error: null,
    };
  } catch (cause) {
    console.error("[timesheet-csv-import] unexpected failure:", cause);
    const message =
      cause instanceof Error
        ? cause.message
        : formatImportError(cause as { message: string }, "Failed to import timesheets.");
    return {
      imported: 0,
      duplicatesSkipped: 0,
      disregarded,
      error: message || "Failed to import timesheets.",
    };
  }
}
