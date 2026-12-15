import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase, isSupabaseConfigured } from "./supabase";
import { isHiredLabourWorker } from "./hired-labour";
import { normalizeLeaveTypeLabel } from "./leave-type-calendar";
import {
  fetchWorkerLeavePayRuleCondition,
  formatLeavePayRuleNoteSuffix,
} from "./pay-rule-templates";
import { getProjectDisplayName, resolveProjectId } from "./project-resolver";
import {
  formatDateOnly,
  getCalendarDaysInRange,
  isWeekendIso,
} from "./scheduler-utils";
import { isSupabaseMissingColumnError } from "./supabase-errors";
import {
  isZeroHourLeaveType,
  loggedTimesheetHours,
  remainingLeaveHours,
  resolveLeaveTimesheetDaySpec,
  shouldPersistWaLeaveWithoutPayRow,
  resolveStandardDailyOrdinaryHours,
  sanitizeWorkerTimesheetWrite,
} from "./leave-timesheet-rules";
import type { ClassifiedLeaveDay } from "./leave-deduction-engine";

export interface GenerateLeaveTimesheetsInput {
  leaveRequestId: string;
  workerId: string;
  startDate: string;
  endDate: string;
  leaveType?: string | null;
  projectId?: string | null;
  classifiedDays?: ClassifiedLeaveDay[];
  /** Optional write client (service-role) for admin bulk leave. */
  client?: SupabaseClient;
}

export function formatLeaveTimesheetApprovalToast(
  generatedCount: number,
  leaveType?: string | null,
  options?: { workerState?: string | null; payRuleName?: string | null }
): string {
  if (generatedCount === 0) {
    return "Leave approved. No new timesheet rows were needed.";
  }

  const normalized = normalizeLeaveTypeLabel(leaveType);
  if (isZeroHourLeaveType(normalized, options)) {
    return `Leave approved and ${generatedCount} pending timesheet row(s) created (${normalized}, 0.0 hrs).`;
  }

  return `Leave approved and timesheets generated for ${generatedCount} day(s) in the leave range.`;
}

const TIMESHEET_PROJECT_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isTimesheetProjectUuid(value: string): boolean {
  return TIMESHEET_PROJECT_UUID_RE.test(value);
}

/**
 * worker_timesheets.project_id is uuid. leave_requests.project_id is text and
 * may still hold a slug or display name on historical rows.
 */
async function resolveLeaveTimesheetProject(
  rawProjectId?: string | null
): Promise<{ projectId: string | null; projectName: string | null }> {
  const trimmed = rawProjectId?.trim() || "";
  if (!trimmed) {
    return { projectId: null, projectName: null };
  }

  if (isTimesheetProjectUuid(trimmed)) {
    return {
      projectId: trimmed,
      projectName: getProjectDisplayName(trimmed)?.trim() || null,
    };
  }

  const resolved = await resolveProjectId(trimmed);
  if (resolved.id && isTimesheetProjectUuid(resolved.id)) {
    return {
      projectId: resolved.id,
      projectName: getProjectDisplayName(resolved.id)?.trim() || trimmed,
    };
  }

  return { projectId: null, projectName: trimmed };
}

function stripNullishFields(row: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value !== undefined && value !== null) next[key] = value;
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

function postgresMissingColumn(message: string): string | null {
  const match = message.match(/column "([^"]+)" of relation "[^"]+"/i);
  return match?.[1]?.trim() || null;
}

async function insertLeaveTimesheetRow(
  payloads: Record<string, unknown>[],
  client: SupabaseClient
): Promise<{ ok: boolean; error: string | null }> {
  const workDate = String(payloads[0]?.work_date ?? "");
  if (isWeekendIso(workDate)) {
    return { ok: false, error: null };
  }

  let lastError: string | null = null;
  for (const raw of payloads) {
    let payload = sanitizeWorkerTimesheetWrite(raw);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { error } = await client.from("worker_timesheets").insert([payload]);
      if (!error) return { ok: true, error: null };
      lastError = error.message;
      if (/duplicate|unique|already exists/i.test(error.message)) {
        // A worked row and a leave row must both exist on the same date.
        // Only a repeat of this leave insert is "already there".
        if (/leave_request_id/i.test(error.message)) {
          return { ok: true, error: null };
        }
        console.warn("[leave-timesheets] Insert blocked by unique index:", error.message);
        return { ok: false, error: error.message };
      }

      const missing =
        postgresMissingColumn(error.message) ??
        (isSupabaseMissingColumnError(error)
          ? error.message.match(/'([^']+)' column/i)?.[1] ?? null
          : null);
      if (missing && missing in payload && missing !== "work_date" && missing !== "worker_id") {
        const next = { ...payload };
        delete next[missing];
        payload = next;
        continue;
      }

      if (!isSupabaseMissingColumnError(error) && !postgresMissingColumn(error.message)) {
        console.warn("[leave-timesheets] Insert failed:", error.message);
        return { ok: false, error: error.message };
      }
      break;
    }
  }
  return {
    ok: false,
    error: lastError ?? "Failed to insert leave timesheet row.",
  };
}

async function updateZeroHourLeaveTimesheetRow(
  id: string,
  payload: Record<string, unknown>,
  client: SupabaseClient
): Promise<{ ok: boolean; error: string | null }> {
  if (isWeekendIso(String(payload.work_date ?? ""))) {
    return { ok: false, error: null };
  }

  let next = sanitizeWorkerTimesheetWrite(payload);
  delete next.id;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { error } = await client.from("worker_timesheets").update(next).eq("id", id);
    if (!error) return { ok: true, error: null };
    const missing =
      postgresMissingColumn(error.message) ??
      (isSupabaseMissingColumnError(error)
        ? error.message.match(/'([^']+)' column/i)?.[1] ?? null
        : null);
    if (missing && missing in next && missing !== "work_date" && missing !== "worker_id") {
      const stripped = { ...next };
      delete stripped[missing];
      next = stripped;
      continue;
    }
    console.warn("[leave-timesheets] Zero-hour leave update failed:", error.message);
    return { ok: false, error: error.message };
  }
  return { ok: false, error: "Failed to update zero-hour leave timesheet row." };
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Leave rows must not consume the ordinary-hour cap of a worked day. */
function isExistingLeaveTimesheetRow(row: Record<string, unknown>): boolean {
  if (String(row.leave_request_id ?? "").trim()) return true;
  const notes = String(row.notes ?? "").toLowerCase();
  return (
    notes.includes("leave") ||
    notes.includes("sick") ||
    notes.includes("rdo") ||
    notes.includes("public holiday") ||
    notes.includes("picnic")
  );
}

/** Submitted or draft worked rows count toward the day's ordinary-hour cap. */
function countsAsLoggedTimesheet(row: Record<string, unknown>): boolean {
  if (row.is_draft === true) return true;
  const status = String(row.status ?? "").trim().toLowerCase();
  if (!status || status === "draft") return true;
  return status !== "rejected" && status !== "declined" && status !== "void";
}

/** Create leave-driven timesheet rows for each day in an approved leave range. */
export async function generateTimesheetsForApprovedLeave(
  input: GenerateLeaveTimesheetsInput
): Promise<{ generated: number; error: string | null }> {
  if (!isSupabaseConfigured()) {
    return { generated: 0, error: null };
  }

  const writeClient = input.client ?? supabase;
  const workerLookup = await writeClient
    .from("workers")
    .select("id, state, worker_category")
    .eq("id", input.workerId)
    .maybeSingle();
  const worker = (workerLookup.data ?? null) as {
    id?: string;
    state?: string | null;
    worker_category?: string | null;
  } | null;
  if (isHiredLabourWorker(worker)) {
    return { generated: 0, error: null };
  }

  const startDate = formatDateOnly(input.startDate);
  const endDate = formatDateOnly(input.endDate);
  if (!startDate || !endDate || endDate < startDate) {
    return { generated: 0, error: null };
  }

  const leaveType = normalizeLeaveTypeLabel(input.leaveType);
  const payRuleMatch = await fetchWorkerLeavePayRuleCondition(
    input.workerId,
    leaveType
  );
  const payRuleSuffix = payRuleMatch.condition
    ? formatLeavePayRuleNoteSuffix({
        conditionName: payRuleMatch.condition.condition_name,
        templateName: payRuleMatch.templateName,
      })
    : "";

  let { projectId, projectName } = await resolveLeaveTimesheetProject(input.projectId);
  if (!projectId) {
    const { resolveWorkerLeaveProject } = await import("./leave-project-resolution");
    const fallback = await resolveWorkerLeaveProject(worker, input.projectId);
    if (fallback.projectId) {
      projectId = fallback.projectId;
      projectName = fallback.projectName;
    }
  }
  const calendarDays = getCalendarDaysInRange(
    new Date(`${startDate}T12:00:00`),
    new Date(`${endDate}T12:00:00`)
  );
  const classifiedByDate = new Map(
    (input.classifiedDays ?? []).map((day) => [day.date, day])
  );

  if (calendarDays.length === 0) {
    return { generated: 0, error: null };
  }

  const existingLookup = await writeClient
    .from("worker_timesheets")
    .select(
      "id, work_date, total_hours, work_hours, daily_total_hours, is_draft, status, leave_request_id, notes"
    )
    .eq("worker_id", input.workerId)
    .gte("work_date", startDate)
    .lte("work_date", endDate);

  let existingRows = existingLookup.data as Array<Record<string, unknown>> | null;
  let fetchError = existingLookup.error;
  if (
    fetchError &&
    (isSupabaseMissingColumnError(fetchError) ||
      /column .* does not exist/i.test(fetchError.message))
  ) {
    const fallback = await writeClient
      .from("worker_timesheets")
      .select("id, work_date, total_hours, leave_request_id, notes")
      .eq("worker_id", input.workerId)
      .gte("work_date", startDate)
      .lte("work_date", endDate);
    existingRows = fallback.data as Array<Record<string, unknown>> | null;
    fetchError = fallback.error;
  }

  if (fetchError) {
    console.warn("[leave-timesheets] Existing timesheet lookup failed:", fetchError.message);
    if (!/column "date"|relation "timesheets"/i.test(fetchError.message)) {
      return { generated: 0, error: fetchError.message };
    }
    existingRows = [];
  }

  const existingHoursByDate = new Map<string, number>();
  const leaveAlreadyBooked = new Set<string>();
  const zeroHourLeaveRowIds = new Map<string, string>();
  for (const row of existingRows ?? []) {
    const workDate = formatDateOnly(String(row.work_date ?? ""));
    if (!workDate) continue;
    const loggedHours = loggedTimesheetHours({
      daily_total_hours: numberOrNull(row.daily_total_hours),
      total_hours: numberOrNull(row.total_hours),
      work_hours: numberOrNull(row.work_hours),
    });
    if (String(row.leave_request_id ?? "") === input.leaveRequestId) {
      if (loggedHours > 0) {
        leaveAlreadyBooked.add(workDate);
      } else if (row.id) {
        zeroHourLeaveRowIds.set(workDate, String(row.id));
      }
    }
    if (isExistingLeaveTimesheetRow(row)) continue;
    if (!countsAsLoggedTimesheet(row)) continue;
    existingHoursByDate.set(workDate, (existingHoursByDate.get(workDate) ?? 0) + loggedHours);
  }

  const now = new Date().toISOString();
  let generated = 0;
  let attemptedWeekdays = 0;
  let lastInsertError: string | null = null;

  const dailyCap = resolveStandardDailyOrdinaryHours({
    workerState: worker?.state ?? null,
    payRuleName: payRuleMatch.templateName,
  });

  for (const day of calendarDays) {
    if (leaveAlreadyBooked.has(day.iso)) continue;

    const classified = classifiedByDate.get(day.iso);
    if (classified?.classification === "weekend" || isWeekendIso(day.iso)) continue;

    const existingHours = existingHoursByDate.get(day.iso) ?? 0;
    const topUpHours = remainingLeaveHours(dailyCap, existingHours);
    const dayLeaveType =
      classified?.classification === "public_holiday"
        ? "Public Holiday"
        : classified?.classification === "rdo"
          ? "RDO"
          : leaveType;
    const persistZeroWaLwop = shouldPersistWaLeaveWithoutPayRow(dayLeaveType, {
      workerState: worker?.state ?? null,
      payRuleName: payRuleMatch.templateName,
    });
    if (topUpHours <= 0 && !persistZeroWaLwop) continue;

    attemptedWeekdays += 1;
    const daySpec = resolveLeaveTimesheetDaySpec(dayLeaveType, day.iso, {
      workerState: worker?.state ?? null,
      payRuleName: payRuleMatch.templateName,
      hoursOverride: topUpHours,
    });
    if (daySpec.totalHours <= 0 && !persistZeroWaLwop) continue;
    const dayNotes = `${dayLeaveType}${payRuleSuffix} - Auto-generated from approved leave request`;

    const fullPayload = sanitizeWorkerTimesheetWrite(stripNullishFields({
      worker_id: input.workerId,
      work_date: day.iso,
      project_id: projectId,
      project_name: projectName,
      start_time: daySpec.startTime,
      finish_time: daySpec.finishTime,
      break_minutes: 0,
      total_hours: daySpec.totalHours,
      work_hours: daySpec.workHours,
      daily_total_hours: daySpec.totalHours,
      activities: daySpec.activities,
      breaks: [],
      notes: dayNotes,
      status: "pending",
      is_draft: false,
      submitted_at: now,
      leave_request_id: input.leaveRequestId,
      updated_at: now,
    }));

    const existingZeroId = zeroHourLeaveRowIds.get(day.iso);
    if (existingZeroId) {
      const updated = await updateZeroHourLeaveTimesheetRow(
        existingZeroId,
        fullPayload,
        writeClient
      );
      if (updated.ok) {
        generated += 1;
        leaveAlreadyBooked.add(day.iso);
      } else if (updated.error) {
        lastInsertError = updated.error;
      }
      continue;
    }

    const withoutLeaveRequestId = omitFields(fullPayload, ["leave_request_id"]);
    // Drop project_id if FK fails against projects (invalid UUID / missing row).
    const withoutProject = omitFields(fullPayload, ["project_id"]);
    const legacyPayload = sanitizeWorkerTimesheetWrite(stripNullishFields({
      worker_id: input.workerId,
      work_date: day.iso,
      project_id: projectId,
      project_name: projectName,
      start_time: daySpec.startTime,
      finish_time: daySpec.finishTime,
      break_minutes: 0,
      total_hours: daySpec.totalHours,
      notes: dayNotes,
      status: "pending",
      updated_at: now,
    }));

    const inserted = await insertLeaveTimesheetRow(
      [
        fullPayload,
        withoutLeaveRequestId,
        withoutProject,
        omitFields(legacyPayload, ["project_id"]),
        legacyPayload,
      ],
      writeClient
    );

    if (inserted.ok) {
      generated += 1;
      leaveAlreadyBooked.add(day.iso);
    } else if (inserted.error) {
      lastInsertError = inserted.error;
    }
  }

  if (attemptedWeekdays > 0 && generated === 0 && lastInsertError) {
    return { generated: 0, error: lastInsertError };
  }

  return { generated, error: null };
}
