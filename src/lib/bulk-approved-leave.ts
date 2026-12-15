import type { SupabaseClient } from "@supabase/supabase-js";
import { insertCompanyCalendarDays } from "@/lib/company-calendar-days";
import { isHiredLabourWorker } from "@/lib/hired-labour";
import {
  toLeaveRequestDbLeaveType,
  type LeaveRequestDbLeaveType,
} from "@/lib/leave-requests";
import {
  ensureMinorWorksProject,
  resolveWorkerLeaveProject,
} from "@/lib/leave-project-resolution";
import {
  loggedTimesheetHours,
  remainingLeaveHours,
  resolveLeaveTimesheetDaySpec,
  resolveStandardDailyOrdinaryHours,
  sanitizeWorkerTimesheetWrite,
  shouldPersistWaLeaveWithoutPayRow,
} from "@/lib/leave-timesheet-rules";
import { resolveLeaveCalendarPresentation } from "@/lib/leave-type-calendar";
import { formatDateOnly, getCalendarDaysInRange, isWeekendIso } from "@/lib/scheduler-utils";
import {
  isSupabaseConfigured,
  supabase,
  type Worker,
} from "@/lib/supabase";
import { isSupabaseMissingColumnError } from "@/lib/supabase-errors";
import {
  mapLeaveKindToDbLeaveType,
  normalizeScheduledLeaveState,
  upsertScheduledStateLeaveRule,
} from "@/lib/scheduled-state-leave-rules";
import { WORKER_CALENDAR_EVENTS_TABLE } from "@/lib/supabase-schema-cache";
import type { BulkLeaveInput, BulkRdoInsertResult } from "@/lib/worker-calendar-events";
import { getWorkerDisplayName } from "@/lib/worker-utils";

export type BulkApprovedLeaveInput = BulkLeaveInput & {
  /** ALL | NSW | ACT | WA | NZ — persisted on future-worker rules. */
  stateFilter?: string | null;
  /** Persist rule so new workers added before the leave date inherit it. */
  applyToFutureWorkers?: boolean;
  /** Optional service-role client for admin bulk inserts (bypasses RLS). */
  client?: SupabaseClient;
};

export type BulkApprovedLeaveResult = BulkRdoInsertResult & {
  timesheetsCreated: number;
  leaveRequestsCreated: number;
  rulesSaved: number;
  /** Non-fatal issues when at least some leave/timesheets were saved. */
  warning?: string | null;
};

const INSERT_CHUNK_SIZE = 150;

const LEAVE_SELECT_COLS =
  "id, worker_id, leave_type, status, start_date, end_date, first_date, last_date, project_id, project_name";

type WorkerProject = { projectId: string | null; projectName: string | null };

function countWeekdays(startDate: string, endDate: string): number {
  const days = getCalendarDaysInRange(
    new Date(`${startDate}T12:00:00`),
    new Date(`${endDate}T12:00:00`)
  );
  return days.filter((day) => !isWeekendIso(day.iso)).length;
}

function weekdayIsos(startDate: string, endDate: string): string[] {
  return getCalendarDaysInRange(
    new Date(`${startDate}T12:00:00`),
    new Date(`${endDate}T12:00:00`)
  )
    .filter((day) => !isWeekendIso(day.iso))
    .map((day) => day.iso);
}

function isMissingRelationError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("does not exist") ||
    lower.includes("schema cache") ||
    lower.includes("could not find the table") ||
    /relation .* does not exist/i.test(message)
  );
}

function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  return aStart <= bEnd && aEnd >= bStart;
}

function leaveRowDates(row: Record<string, unknown>): {
  start: string;
  end: string;
} {
  const start = formatDateOnly(
    (row.start_date as string | undefined) ??
      (row.first_date as string | undefined)
  );
  const end = formatDateOnly(
    (row.end_date as string | undefined) ??
      (row.last_date as string | undefined)
  );
  return { start, end };
}

async function insertChunks(
  client: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
  selectCols = "id"
): Promise<{ data: Record<string, unknown>[]; error: string | null }> {
  if (rows.length === 0) return { data: [], error: null };

  const saved: Record<string, unknown>[] = [];
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + INSERT_CHUNK_SIZE);
    const { data, error } = await client.from(table).insert(chunk).select(selectCols);
    if (error) {
      return {
        data: saved,
        error: `${error.message}${error.code ? ` | code=${error.code}` : ""}`,
      };
    }
    for (const row of data ?? []) {
      saved.push(row as unknown as Record<string, unknown>);
    }
  }
  return { data: saved, error: null };
}

async function fetchExistingApprovedLeaveBulk(
  client: SupabaseClient,
  workerIds: string[],
  leaveType: string,
  startDate: string,
  endDate: string
): Promise<Map<string, { id: string; project_id: string | null }>> {
  const byWorker = new Map<string, { id: string; project_id: string | null }>();
  if (workerIds.length === 0) return byWorker;

  let { data, error } = await client
    .from("leave_requests")
    .select(LEAVE_SELECT_COLS)
    .in("worker_id", workerIds)
    .eq("leave_type", leaveType)
    .in("status", ["approved", "Approved", "APPROVED"])
    .lte("start_date", endDate)
    .gte("end_date", startDate);

  if (error && isSupabaseMissingColumnError(error)) {
    ({ data, error } = await client
      .from("leave_requests")
      .select(LEAVE_SELECT_COLS)
      .in("worker_id", workerIds)
      .eq("leave_type", leaveType)
      .in("status", ["approved", "Approved", "APPROVED"])
      .lte("first_date", endDate)
      .gte("last_date", startDate));
  }

  if (error) {
    // Broader fetch then filter — still one query, not N.
    const fallback = await client
      .from("leave_requests")
      .select(LEAVE_SELECT_COLS)
      .in("worker_id", workerIds)
      .eq("leave_type", leaveType)
      .in("status", ["approved", "Approved", "APPROVED"])
      .limit(5000);
    if (fallback.error) {
      console.warn(
        "[bulk-approved-leave] existing leave bulk lookup failed:",
        fallback.error.message
      );
      return byWorker;
    }
    data = fallback.data;
  }

  for (const row of data ?? []) {
    const record = row as Record<string, unknown>;
    const workerId = String(record.worker_id ?? "");
    if (!workerId || byWorker.has(workerId)) continue;
    const { start, end } = leaveRowDates(record);
    if (!start || !end || !rangesOverlap(start, end, startDate, endDate)) continue;
    byWorker.set(workerId, {
      id: String(record.id),
      project_id: record.project_id ? String(record.project_id) : null,
    });
  }

  return byWorker;
}

async function fetchExistingTimesheetHours(
  client: SupabaseClient,
  workerIds: string[],
  startDate: string,
  endDate: string
): Promise<Map<string, number>> {
  const hoursByKey = new Map<string, number>();
  if (workerIds.length === 0) return hoursByKey;

  const primary = await client
    .from("worker_timesheets")
    .select(
      "worker_id, work_date, total_hours, work_hours, daily_total_hours, status, is_draft, leave_request_id, notes"
    )
    .in("worker_id", workerIds)
    .gte("work_date", startDate)
    .lte("work_date", endDate);

  let rows = primary.data as Array<Record<string, unknown>> | null;
  let error = primary.error;
  if (error && isSupabaseMissingColumnError(error)) {
    const fallback = await client
      .from("worker_timesheets")
      .select("worker_id, work_date, total_hours")
      .in("worker_id", workerIds)
      .gte("work_date", startDate)
      .lte("work_date", endDate);
    rows = fallback.data as Array<Record<string, unknown>> | null;
    error = fallback.error;
  }

  if (error) {
    console.warn(
      "[bulk-approved-leave] existing timesheet bulk lookup failed:",
      error.message
    );
    return hoursByKey;
  }

  for (const row of rows ?? []) {
    const status = String(row.status ?? "").trim().toLowerCase();
    if (status === "rejected" || status === "declined" || status === "void") continue;
    if (String(row.leave_request_id ?? "").trim()) continue;
    const notes = String(row.notes ?? "").toLowerCase();
    if (
      notes.includes("leave") ||
      notes.includes("sick") ||
      notes.includes("rdo") ||
      notes.includes("public holiday") ||
      notes.includes("picnic")
    ) {
      continue;
    }
    const workerId = String(row.worker_id ?? "");
    const workDate = formatDateOnly(String(row.work_date ?? ""));
    if (!workerId || !workDate) continue;
    const key = `${workerId}_${workDate}`;
    const hours = loggedTimesheetHours({
      daily_total_hours: Number(row.daily_total_hours),
      total_hours: Number(row.total_hours),
      work_hours: Number(row.work_hours),
    });
    hoursByKey.set(key, (hoursByKey.get(key) ?? 0) + hours);
  }
  return hoursByKey;
}

/** Workers that already have a calendar block overlapping this leave window. */
async function fetchExistingCalendarWorkerIds(
  client: SupabaseClient,
  workerIds: string[],
  startDate: string,
  endDate: string,
  leaveRequestIds: string[]
): Promise<Set<string>> {
  const existing = new Set<string>();
  if (workerIds.length === 0) return existing;

  if (leaveRequestIds.length > 0) {
    const byRequest = await client
      .from(WORKER_CALENDAR_EVENTS_TABLE)
      .select("worker_id, leave_request_id")
      .in("leave_request_id", leaveRequestIds);
    if (!byRequest.error) {
      for (const row of byRequest.data ?? []) {
        const workerId = String((row as { worker_id?: string }).worker_id ?? "");
        if (workerId) existing.add(workerId);
      }
    } else if (
      !isSupabaseMissingColumnError(byRequest.error) &&
      !isMissingRelationError(byRequest.error.message)
    ) {
      console.warn(
        "[bulk-approved-leave] existing calendar by leave_request_id lookup failed:",
        byRequest.error.message
      );
    }
  }

  const remaining = workerIds.filter((id) => !existing.has(id));
  if (remaining.length === 0) return existing;

  const byRange = await client
    .from(WORKER_CALENDAR_EVENTS_TABLE)
    .select("worker_id, start_date, end_date")
    .in("worker_id", remaining)
    .lte("start_date", endDate)
    .gte("end_date", startDate);

  if (byRange.error) {
    if (
      !isSupabaseMissingColumnError(byRange.error) &&
      !isMissingRelationError(byRange.error.message)
    ) {
      console.warn(
        "[bulk-approved-leave] existing calendar range lookup failed:",
        byRange.error.message
      );
    }
    return existing;
  }

  for (const row of byRange.data ?? []) {
    const record = row as {
      worker_id?: string;
      start_date?: string;
      end_date?: string;
    };
    const workerId = String(record.worker_id ?? "");
    const start = formatDateOnly(record.start_date);
    const end = formatDateOnly(record.end_date);
    if (
      workerId &&
      start &&
      end &&
      rangesOverlap(start, end, startDate, endDate)
    ) {
      existing.add(workerId);
    }
  }

  return existing;
}

function resolveWorkerProjectSync(
  worker: Worker,
  minorWorks: { projectId: string | null; projectName: string }
): WorkerProject {
  const fromId =
    worker.assigned_project_id?.trim() ||
    worker.project_id?.trim() ||
    (Array.isArray(worker.assigned_project_ids)
      ? worker.assigned_project_ids.find((id) => String(id ?? "").trim())
      : null) ||
    null;
  if (fromId) {
    return {
      projectId: String(fromId).trim(),
      projectName:
        worker.assigned_project_name?.trim() ||
        worker.project_name?.trim() ||
        null,
    };
  }
  return {
    projectId: minorWorks.projectId,
    projectName: minorWorks.projectName,
  };
}

function buildLeavePayload(input: {
  worker: Worker;
  leaveType: LeaveRequestDbLeaveType;
  startDate: string;
  endDate: string;
  weekdayCount: number;
  reason: string;
  project: WorkerProject;
}): Record<string, unknown> {
  const workerName = getWorkerDisplayName(input.worker);
  return {
    worker_id: input.worker.id,
    worker_name: workerName,
    leave_type: input.leaveType,
    start_date: input.startDate,
    first_date: input.startDate,
    end_date: input.endDate,
    last_date: input.endDate,
    number_of_days: input.weekdayCount,
    total_days: input.weekdayCount,
    days: input.weekdayCount,
    duration_days: input.weekdayCount,
    reason: input.reason,
    notes: input.reason,
    status: "approved",
    project_id: input.project.projectId,
    project_name: input.project.projectName,
  };
}

async function persistFutureWorkerRule(
  input: BulkApprovedLeaveInput,
  startDate: string,
  endDate: string
): Promise<{ saved: number; warning: string | null }> {
  const state = normalizeScheduledLeaveState(input.stateFilter ?? "ALL");
  const leaveType = toLeaveRequestDbLeaveType(
    mapLeaveKindToDbLeaveType(input.leaveKind)
  );
  let saved = 0;
  let warning: string | null = null;

  try {
    const ruleResult = await upsertScheduledStateLeaveRule({
      leaveKind: input.leaveKind,
      leaveType,
      startDate,
      endDate,
      state,
      notes: input.notes,
      applyToFutureWorkers: true,
    });
    if (!ruleResult.error) {
      saved += 1;
    } else if (isMissingRelationError(ruleResult.error)) {
      warning =
        "Leave saved for selected workers, but scheduled_state_leave_rules table is missing — run migration 206 in Supabase to enable future-worker auto-assign.";
      console.warn("[bulk-approved-leave] scheduled rules table missing:", ruleResult.error);
    } else {
      warning = `Leave saved, but future-worker rule failed: ${ruleResult.error}`;
      console.warn("[bulk-approved-leave] scheduled rule save failed:", ruleResult.error);
    }
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Future-worker rule failed.";
    if (isMissingRelationError(message)) {
      warning =
        "Leave saved for selected workers, but scheduled_state_leave_rules table is missing — run migration 206 in Supabase to enable future-worker auto-assign.";
    } else {
      warning = `Leave saved, but future-worker rule failed: ${message}`;
    }
  }

  if (input.leaveKind === "public_holiday" || input.leaveKind === "rdo") {
    const dayType =
      input.leaveKind === "rdo" ? ("rdo" as const) : ("public_holiday" as const);
    const title =
      String(input.notes ?? "").trim() ||
      (dayType === "rdo" ? "Industry RDO" : leaveType);
    const days = getCalendarDaysInRange(
      new Date(`${startDate}T12:00:00`),
      new Date(`${endDate}T12:00:00`)
    );
    const companyDays = days.map((day) => ({
      date: day.iso,
      day_type: dayType,
      title,
      state,
    }));
    const companyResult = await insertCompanyCalendarDays(companyDays);
    if (companyResult.error) {
      warning = warning
        ? `${warning} Company calendar: ${companyResult.error}`
        : `Leave saved, but company calendar upsert failed: ${companyResult.error}`;
    }
  }

  return { saved, warning };
}

/**
 * Create approved leave + 8h timesheets + calendar events for selected workers.
 * Batched: 1–2 lookups, in-memory row build, chunked inserts. Idempotent by
 * worker + date overlap + leave type.
 */
export async function assignBulkApprovedLeave(
  input: BulkApprovedLeaveInput
): Promise<BulkApprovedLeaveResult> {
  if (!isSupabaseConfigured()) {
    return {
      error: "Supabase is not configured.",
      created: 0,
      timesheetsCreated: 0,
      leaveRequestsCreated: 0,
      rulesSaved: 0,
    };
  }

  const workers = (input.workers ?? []).filter((worker) => worker?.id);
  if (workers.length === 0) {
    return {
      error: "Select at least one worker.",
      created: 0,
      timesheetsCreated: 0,
      leaveRequestsCreated: 0,
      rulesSaved: 0,
    };
  }

  const startDate = formatDateOnly(input.startDate);
  const endDate = formatDateOnly(input.endDate);
  if (!startDate || !endDate || startDate > endDate) {
    return {
      error: "Start date must be on or before end date.",
      created: 0,
      timesheetsCreated: 0,
      leaveRequestsCreated: 0,
      rulesSaved: 0,
    };
  }

  const writeClient = input.client ?? supabase;
  const leaveType = toLeaveRequestDbLeaveType(
    mapLeaveKindToDbLeaveType(input.leaveKind)
  );
  const reason =
    String(input.notes ?? "").trim() ||
    `${leaveType} - Bulk admin calendar leave (pre-approved)`;
  const weekdayCount = Math.max(1, countWeekdays(startDate, endDate));
  const days = weekdayIsos(startDate, endDate);
  const eligibleWorkers = workers.filter((worker) => !isHiredLabourWorker(worker));
  const workerIds = eligibleWorkers.map((worker) => worker.id);

  const minorWorks = await ensureMinorWorksProject();

  // Resolve projects in memory (assigned_project_id → Minor Works). Only hit the
  // network for workers with no assignment field at all.
  const projectByWorker = new Map<string, WorkerProject>();
  const needsLookup: Worker[] = [];
  for (const worker of eligibleWorkers) {
    const sync = resolveWorkerProjectSync(worker, minorWorks);
    if (sync.projectId) {
      projectByWorker.set(worker.id, sync);
    } else {
      needsLookup.push(worker);
    }
  }
  if (needsLookup.length > 0) {
    await Promise.all(
      needsLookup.map(async (worker) => {
        const resolved = await resolveWorkerLeaveProject(worker);
        projectByWorker.set(worker.id, {
          projectId: resolved.projectId,
          projectName: resolved.projectName,
        });
      })
    );
  }

  const [existingLeave, existingTimesheetHours] = await Promise.all([
    fetchExistingApprovedLeaveBulk(
      writeClient,
      workerIds,
      leaveType,
      startDate,
      endDate
    ),
    fetchExistingTimesheetHours(writeClient, workerIds, startDate, endDate),
  ]);

  const leavePayloads: Record<string, unknown>[] = [];
  for (const worker of eligibleWorkers) {
    if (existingLeave.has(worker.id)) continue;
    leavePayloads.push(
      buildLeavePayload({
        worker,
        leaveType,
        startDate,
        endDate,
        weekdayCount,
        reason,
        project: projectByWorker.get(worker.id) ?? {
          projectId: minorWorks.projectId,
          projectName: minorWorks.projectName,
        },
      })
    );
  }

  let leaveInsertError: string | null = null;
  let leaveRequestsCreated = 0;
  const leaveIdByWorker = new Map<string, string>();

  for (const [workerId, existing] of existingLeave) {
    leaveIdByWorker.set(workerId, existing.id);
  }

  if (leavePayloads.length > 0) {
    let inserted = await insertChunks(
      writeClient,
      "leave_requests",
      leavePayloads,
      "id, worker_id, status"
    );

    // Strip optional project columns once if the schema rejects them.
    if (
      inserted.error &&
      /project_id|project_name|assigned_project/i.test(inserted.error)
    ) {
      const stripped = leavePayloads.map((row) => {
        const next = { ...row };
        delete next.project_id;
        delete next.project_name;
        return next;
      });
      inserted = await insertChunks(
        writeClient,
        "leave_requests",
        stripped,
        "id, worker_id, status"
      );
    }

    if (inserted.error && inserted.data.length === 0) {
      leaveInsertError = inserted.error;
    } else {
      leaveRequestsCreated = inserted.data.length;
      for (const row of inserted.data) {
        const workerId = String(row.worker_id ?? "");
        const id = String(row.id ?? "");
        if (workerId && id) leaveIdByWorker.set(workerId, id);
      }
      if (inserted.error) {
        leaveInsertError = inserted.error;
      }
    }

    // Approve any rows that landed as pending.
    const pendingIds = inserted.data
      .filter(
        (row) =>
          String(row.status ?? "")
            .trim()
            .toLowerCase() !== "approved"
      )
      .map((row) => String(row.id ?? ""))
      .filter(Boolean);
    if (pendingIds.length > 0) {
      await writeClient
        .from("leave_requests")
        .update({ status: "approved" })
        .in("id", pendingIds);
    }
  }

  // Match leave IDs for workers that raced another insert between lookup and write.
  if (leaveIdByWorker.size < eligibleWorkers.length) {
    const missing = eligibleWorkers
      .map((worker) => worker.id)
      .filter((id) => !leaveIdByWorker.has(id));
    if (missing.length > 0) {
      const raced = await fetchExistingApprovedLeaveBulk(
        writeClient,
        missing,
        leaveType,
        startDate,
        endDate
      );
      for (const [workerId, existing] of raced) {
        leaveIdByWorker.set(workerId, existing.id);
      }
    }
  }

  const presentation = resolveLeaveCalendarPresentation({
    leaveType,
    status: "approved",
  });

  const existingCalendarWorkers = await fetchExistingCalendarWorkerIds(
    writeClient,
    eligibleWorkers.map((worker) => worker.id),
    startDate,
    endDate,
    [...leaveIdByWorker.values()]
  );

  const calendarRows: Record<string, unknown>[] = [];
  const timesheetRows: Record<string, unknown>[] = [];
  const now = new Date().toISOString();

  for (const worker of eligibleWorkers) {
    const leaveRequestId = leaveIdByWorker.get(worker.id);
    if (!leaveRequestId) continue;

    const project =
      projectByWorker.get(worker.id) ??
      ({
        projectId: existingLeave.get(worker.id)?.project_id ?? minorWorks.projectId,
        projectName: minorWorks.projectName,
      } satisfies WorkerProject);

    // Re-saving the same holiday/leave must update cleanly — never duplicate calendar rows.
    if (!existingCalendarWorkers.has(worker.id)) {
      // Omit leave_kind — live worker_calendar_events may lack that column.
      // Picnic Day / PH badges use display_code (+ event_type) instead.
      calendarRows.push({
        worker_id: worker.id,
        worker_name: getWorkerDisplayName(worker),
        project_id: project.projectId,
        project_name: project.projectName,
        event_type: presentation.event_type,
        start_date: startDate,
        end_date: endDate,
        notes: reason,
        display_code: presentation.display_code,
        bg_color: presentation.bg_color,
        text_color: presentation.text_color,
        leave_status: presentation.leave_status,
        leave_request_id: leaveRequestId,
      });
    }

    const dailyCap = resolveStandardDailyOrdinaryHours({
      workerState: worker.state ?? null,
    });
    for (const dayIso of days) {
      if (isWeekendIso(dayIso)) continue;
      const existingHours = existingTimesheetHours.get(`${worker.id}_${dayIso}`) ?? 0;
      const topUpHours = remainingLeaveHours(dailyCap, existingHours);
      const persistZeroWaLwop = shouldPersistWaLeaveWithoutPayRow(leaveType, {
        workerState: worker.state ?? null,
      });
      if (topUpHours <= 0 && !persistZeroWaLwop) continue;
      const daySpec = resolveLeaveTimesheetDaySpec(leaveType, dayIso, {
        workerState: worker.state ?? null,
        hoursOverride: topUpHours,
      });
      if (daySpec.totalHours <= 0 && !persistZeroWaLwop) continue;
      timesheetRows.push(sanitizeWorkerTimesheetWrite({
        worker_id: worker.id,
        work_date: dayIso,
        project_id: project.projectId,
        project_name: project.projectName,
        start_time: daySpec.startTime,
        finish_time: daySpec.finishTime,
        break_minutes: 0,
        total_hours: daySpec.totalHours,
        work_hours: daySpec.workHours,
        daily_total_hours: daySpec.totalHours,
        activities: daySpec.activities,
        breaks: [],
        notes: `${leaveType} - Auto-generated from approved leave request`,
        status: "pending",
        is_draft: false,
        submitted_at: now,
        leave_request_id: leaveRequestId,
        updated_at: now,
      }));
    }
  }

  const warnings: string[] = [];
  const errors: string[] = [];
  if (leaveInsertError) {
    errors.push(`Leave insert: ${leaveInsertError}`);
  }

  let calendarCreated = 0;
  if (calendarRows.length > 0) {
    let calendarInsert = await insertChunks(
      writeClient,
      WORKER_CALENDAR_EVENTS_TABLE,
      calendarRows,
      "id"
    );
    if (
      calendarInsert.error &&
      /is_full_day|start_time|end_time|leave_status|leave_kind|leave_request_id|project_|bg_color|text_color|trade|title|status/i.test(
        calendarInsert.error
      )
    ) {
      const stripped = calendarRows.map((row) => ({
        worker_id: row.worker_id,
        worker_name: row.worker_name,
        event_type: row.event_type,
        start_date: row.start_date,
        end_date: row.end_date,
        notes: row.notes,
        display_code: row.display_code,
        bg_color: row.bg_color,
        text_color: row.text_color,
      }));
      calendarInsert = await insertChunks(
        writeClient,
        WORKER_CALENDAR_EVENTS_TABLE,
        stripped,
        "id"
      );
      if (
        calendarInsert.error &&
        /bg_color|text_color|display_code|worker_name|notes/i.test(calendarInsert.error)
      ) {
        const minimal = stripped.map((row) => ({
          worker_id: row.worker_id,
          worker_name: row.worker_name,
          event_type: row.event_type,
          start_date: row.start_date,
          end_date: row.end_date,
          notes: row.notes,
        }));
        calendarInsert = await insertChunks(
          writeClient,
          WORKER_CALENDAR_EVENTS_TABLE,
          minimal,
          "id"
        );
      }
    }
    calendarCreated = calendarInsert.data.length;
    if (calendarInsert.error) {
      warnings.push(`Calendar sync: ${calendarInsert.error}`);
    }
  }

  let timesheetsCreated = 0;
  if (timesheetRows.length > 0) {
    let timesheetInsert = await insertChunks(
      writeClient,
      "worker_timesheets",
      timesheetRows,
      "id"
    );
    if (
      timesheetInsert.error &&
      /leave_request_id|project_id|activities|breaks|is_draft|submitted_at|work_hours|daily_total/i.test(
        timesheetInsert.error
      )
    ) {
      const stripped = timesheetRows.map((row) => ({
        worker_id: row.worker_id,
        work_date: row.work_date,
        project_id: row.project_id,
        project_name: row.project_name,
        start_time: row.start_time,
        finish_time: row.finish_time,
        break_minutes: row.break_minutes,
        total_hours: row.total_hours,
        notes: row.notes,
        status: row.status,
        updated_at: row.updated_at,
      }));
      timesheetInsert = await insertChunks(
        writeClient,
        "worker_timesheets",
        stripped,
        "id"
      );
      if (
        timesheetInsert.error &&
        /project_id/i.test(timesheetInsert.error)
      ) {
        const withoutProject = stripped.map((row) => {
          const next = { ...row };
          delete next.project_id;
          return next;
        });
        timesheetInsert = await insertChunks(
          writeClient,
          "worker_timesheets",
          withoutProject,
          "id"
        );
      }
    }
    timesheetsCreated = timesheetInsert.data.length;
    if (timesheetInsert.error && timesheetsCreated === 0) {
      errors.push(`Timesheet insert: ${timesheetInsert.error}`);
    } else if (timesheetInsert.error) {
      warnings.push(`Timesheet insert: ${timesheetInsert.error}`);
    }
  }

  let rulesSaved = 0;
  if (input.applyToFutureWorkers) {
    try {
      const rulePersist = await persistFutureWorkerRule(input, startDate, endDate);
      rulesSaved = rulePersist.saved;
      if (rulePersist.warning) warnings.push(rulePersist.warning);
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Future-worker rule failed.";
      warnings.push(`Leave saved, but future-worker rule failed: ${message}`);
    }
  }

  const created = leaveIdByWorker.size;
  if (created === 0 && timesheetsCreated === 0 && calendarCreated === 0) {
    return {
      error:
        errors.slice(0, 3).join(" · ") ||
        "No leave or timesheets were created. Check worker selection and try again.",
      created: 0,
      timesheetsCreated: 0,
      leaveRequestsCreated: 0,
      rulesSaved,
    };
  }

  const warningParts = [...errors.slice(0, 2), ...warnings.slice(0, 2)];
  return {
    error: null,
    warning: warningParts.length > 0 ? warningParts.join(" · ") : null,
    created: Math.max(created, leaveRequestsCreated, timesheetsCreated > 0 ? created : 0),
    timesheetsCreated,
    leaveRequestsCreated,
    rulesSaved,
  };
}
