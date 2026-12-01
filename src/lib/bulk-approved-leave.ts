import type { SupabaseClient } from "@supabase/supabase-js";
import type { CalendarLeaveKind } from "@/lib/calendar-event-styles";
import { insertCompanyCalendarDays } from "@/lib/company-calendar-days";
import {
  insertLeaveRequestResilient,
  toLeaveRequestDbLeaveType,
} from "@/lib/leave-requests";
import { resolveWorkerLeaveProject } from "@/lib/leave-project-resolution";
import { generateTimesheetsForApprovedLeave } from "@/lib/leave-timesheet-generator";
import { formatDateOnly, getCalendarDaysInRange, isWeekendIso } from "@/lib/scheduler-utils";
import {
  isSupabaseConfigured,
  supabase,
  type LeaveRequest,
  type Worker,
} from "@/lib/supabase";
import { isSupabaseMissingColumnError } from "@/lib/supabase-errors";
import {
  mapLeaveKindToDbLeaveType,
  normalizeScheduledLeaveState,
  upsertScheduledStateLeaveRule,
} from "@/lib/scheduled-state-leave-rules";
import { syncApprovedLeaveDailyCalendarEvents } from "@/lib/worker-calendar-events";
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

function countWeekdays(startDate: string, endDate: string): number {
  const days = getCalendarDaysInRange(
    new Date(`${startDate}T12:00:00`),
    new Date(`${endDate}T12:00:00`)
  );
  return days.filter((day) => !isWeekendIso(day.iso)).length;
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

async function findExistingApprovedLeave(
  input: {
    workerId: string;
    leaveType: string;
    startDate: string;
    endDate: string;
  },
  client: SupabaseClient = supabase
): Promise<LeaveRequest | null> {
  const { data, error } = await client
    .from("leave_requests")
    .select("*")
    .eq("worker_id", input.workerId)
    .eq("leave_type", input.leaveType)
    .in("status", ["approved", "Approved", "APPROVED"])
    .lte("start_date", input.endDate)
    .gte("end_date", input.startDate)
    .order("created_at", { ascending: false })
    .limit(8);

  if (error) {
    if (isSupabaseMissingColumnError(error)) {
      const fallback = await client
        .from("leave_requests")
        .select("*")
        .eq("worker_id", input.workerId)
        .eq("leave_type", input.leaveType)
        .in("status", ["approved", "Approved", "APPROVED"])
        .order("created_at", { ascending: false })
        .limit(20);
      if (fallback.error || !fallback.data?.length) return null;
      for (const row of fallback.data) {
        const start = formatDateOnly(
          (row as { start_date?: string; first_date?: string }).start_date ??
            (row as { first_date?: string }).first_date
        );
        const end = formatDateOnly(
          (row as { end_date?: string; last_date?: string }).end_date ??
            (row as { last_date?: string }).last_date
        );
        if (start && end && start <= input.endDate && end >= input.startDate) {
          return {
            id: String((row as { id: string }).id),
            worker_id: input.workerId,
            first_date: start,
            last_date: end,
            number_of_days: 0,
            reason: String((row as { reason?: string }).reason ?? ""),
            signature_url: null,
            status: "approved",
            leave_type: input.leaveType as LeaveRequest["leave_type"],
            project_id: (row as { project_id?: string | null }).project_id ?? null,
            schedule_entry_id: null,
          };
        }
      }
      return null;
    }
    console.warn("[bulk-approved-leave] existing leave lookup failed:", error.message);
    return null;
  }

  const row = (data ?? [])[0] as Record<string, unknown> | undefined;
  if (!row?.id) return null;

  return {
    id: String(row.id),
    worker_id: input.workerId,
    first_date: formatDateOnly(
      (row.start_date as string | undefined) ?? (row.first_date as string | undefined)
    ),
    last_date: formatDateOnly(
      (row.end_date as string | undefined) ?? (row.last_date as string | undefined)
    ),
    number_of_days: Number(row.effective_days_deducted ?? row.number_of_days ?? 0),
    reason: String(row.reason ?? row.notes ?? ""),
    signature_url: row.signature_url ? String(row.signature_url) : null,
    status: "approved",
    leave_type: (row.leave_type as LeaveRequest["leave_type"]) ?? null,
    project_id: row.project_id ? String(row.project_id) : null,
    schedule_entry_id: row.schedule_entry_id
      ? String(row.schedule_entry_id)
      : null,
  };
}

async function ensureApprovedLeaveAndTimesheets(input: {
  worker: Worker;
  startDate: string;
  endDate: string;
  leaveKind: CalendarLeaveKind;
  notes?: string | null;
  client?: SupabaseClient;
}): Promise<{
  leaveRequestId: string | null;
  leaveCreated: boolean;
  timesheetsCreated: number;
  error: string | null;
}> {
  const writeClient = input.client ?? supabase;
  // Exact leave_requests_leave_type_check literal (e.g. "Public Holiday", not a UI slug).
  const leaveType = toLeaveRequestDbLeaveType(
    mapLeaveKindToDbLeaveType(input.leaveKind)
  );
  const workerName = getWorkerDisplayName(input.worker);
  const reason =
    String(input.notes ?? "").trim() ||
    `${leaveType} - Bulk admin calendar leave (pre-approved)`;
  const weekdayCount = Math.max(1, countWeekdays(input.startDate, input.endDate));

  let resolvedProject;
  try {
    resolvedProject = await resolveWorkerLeaveProject(input.worker);
  } catch (cause) {
    return {
      leaveRequestId: null,
      leaveCreated: false,
      timesheetsCreated: 0,
      error:
        cause instanceof Error
          ? `Project resolve failed: ${cause.message}`
          : "Project resolve failed.",
    };
  }

  const existing = await findExistingApprovedLeave(
    {
      workerId: input.worker.id,
      leaveType,
      startDate: input.startDate,
      endDate: input.endDate,
    },
    writeClient
  );

  let leaveRequestId = existing?.id ?? null;
  let leaveCreated = false;

  if (!leaveRequestId) {
    const insertResult = await insertLeaveRequestResilient({
      workerId: input.worker.id,
      workerName,
      worker: input.worker,
      firstDate: input.startDate,
      lastDate: input.endDate,
      numberOfDays: weekdayCount,
      reason,
      signatureUrl: null,
      leaveType,
      projectId: resolvedProject.projectId,
      status: "approved",
      client: writeClient,
    });

    if (insertResult.error || !insertResult.data?.id) {
      const raced = await findExistingApprovedLeave(
        {
          workerId: input.worker.id,
          leaveType,
          startDate: input.startDate,
          endDate: input.endDate,
        },
        writeClient
      );
      if (!raced?.id) {
        return {
          leaveRequestId: null,
          leaveCreated: false,
          timesheetsCreated: 0,
          error: insertResult.error ?? "Failed to create leave request.",
        };
      }
      leaveRequestId = raced.id;
    } else {
      leaveRequestId = insertResult.data.id;
      leaveCreated = true;

      // If DB trigger/check forced pending, flip to approved.
      if (
        String(insertResult.data.status ?? "").trim().toLowerCase() !== "approved"
      ) {
        const { error: statusError } = await writeClient
          .from("leave_requests")
          .update({ status: "approved" })
          .eq("id", leaveRequestId);
        if (statusError) {
          return {
            leaveRequestId,
            leaveCreated: true,
            timesheetsCreated: 0,
            error: `Leave saved but could not approve: ${statusError.message}${
              statusError.code ? ` | code=${statusError.code}` : ""
            }${statusError.details ? ` | ${statusError.details}` : ""}`,
          };
        }
      }
    }
  }

  const timesheetProject = await resolveWorkerLeaveProject(
    input.worker,
    existing?.project_id ?? resolvedProject.projectId
  );

  let calendarError: string | null = null;
  try {
    await syncApprovedLeaveDailyCalendarEvents({
      requestId: leaveRequestId,
      workerId: input.worker.id,
      startDate: input.startDate,
      endDate: input.endDate,
      leaveType,
    });
  } catch (cause) {
    calendarError =
      cause instanceof Error ? cause.message : "Calendar sync failed.";
    console.warn("[bulk-approved-leave] calendar sync failed:", cause);
  }

  const timesheetResult = await generateTimesheetsForApprovedLeave({
    leaveRequestId,
    workerId: input.worker.id,
    startDate: input.startDate,
    endDate: input.endDate,
    leaveType,
    projectId: timesheetProject.projectId,
    client: writeClient,
  });

  if (timesheetResult.error) {
    return {
      leaveRequestId,
      leaveCreated,
      timesheetsCreated: timesheetResult.generated,
      error: `Leave saved but timesheet creation failed: ${timesheetResult.error}`,
    };
  }

  if (calendarError && timesheetResult.generated === 0 && !leaveCreated) {
    return {
      leaveRequestId,
      leaveCreated,
      timesheetsCreated: 0,
      error: `Leave already existed but calendar/timesheet sync failed: ${calendarError}`,
    };
  }

  return {
    leaveRequestId,
    leaveCreated,
    timesheetsCreated: timesheetResult.generated,
    error: null,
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
 * Idempotent by worker + date overlap + leave type. Never swallows insert errors.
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

  let created = 0;
  let timesheetsCreated = 0;
  let leaveRequestsCreated = 0;
  const errors: string[] = [];
  const warnings: string[] = [];

  const writeClient = input.client ?? supabase;

  for (const worker of workers) {
    try {
      const result = await ensureApprovedLeaveAndTimesheets({
        worker,
        startDate,
        endDate,
        leaveKind: input.leaveKind,
        notes: input.notes,
        client: writeClient,
      });
      if (result.error) {
        errors.push(`${getWorkerDisplayName(worker)}: ${result.error}`);
        // Still count partial progress when leave row exists.
        if (result.leaveRequestId) {
          created += 1;
          if (result.leaveCreated) leaveRequestsCreated += 1;
          timesheetsCreated += result.timesheetsCreated;
        }
        continue;
      }
      if (result.leaveCreated) {
        leaveRequestsCreated += 1;
        created += 1;
      } else if (result.timesheetsCreated > 0 || result.leaveRequestId) {
        created += 1;
      } else {
        errors.push(
          `${getWorkerDisplayName(worker)}: No leave or timesheet was created.`
        );
      }
      timesheetsCreated += result.timesheetsCreated;
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Unexpected leave assign error.";
      errors.push(`${getWorkerDisplayName(worker)}: ${message}`);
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

  if (created === 0) {
    return {
      error:
        errors.slice(0, 3).join(" · ") ||
        "No leave or timesheets were created. Check worker selection and try again.",
      created: 0,
      timesheetsCreated,
      leaveRequestsCreated,
      rulesSaved,
    };
  }

  const warningParts = [...errors.slice(0, 2), ...warnings.slice(0, 1)];
  return {
    error: null,
    warning: warningParts.length > 0 ? warningParts.join(" · ") : null,
    created,
    timesheetsCreated,
    leaveRequestsCreated,
    rulesSaved,
  };
}
