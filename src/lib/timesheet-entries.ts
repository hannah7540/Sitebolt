import type { SupabaseClient } from "@supabase/supabase-js";
import {
  supabase,
  isSupabaseConfigured,
  type WorkerTimesheet,
  type TimesheetStatus,
} from "./supabase";
import { getProjectDisplayName, isProjectUuid, resolveProjectId } from "./project-resolver";
import {
  isSupabaseMissingColumnError,
  isSupabaseSchemaOrConstraintError,
  toSupabaseRequestError,
} from "./supabase-errors";
import {
  addDaysToIsoDate,
  calculateDailyTotalsFromSlots,
  isTimesheetPending,
  normalizeTimesheetStatus,
  toTimesheetDateKey,
  validateTimesheetWorkDate,
  type TimesheetActivitySlot,
  type TimesheetBreakSlot,
} from "./timesheet-utils";
import {
  blocksNewWorkedTimesheet,
  isWorkedTimesheetRow,
  sameDayTimesheets,
} from "./worker-timesheet-day";
import { WEEKEND_LEAVE_TIMESHEET_MESSAGE } from "./leave-timesheet-rules";
import { isWeekendIso } from "./scheduler-utils";
import {
  nullIfBlank,
  nullIfBlankDate,
  parseMissingColumnFromError,
  sanitizeWritePayload,
  stripMissingColumn,
} from "./form-payload-utils";
import {
  validateActBreakRequirement,
  resolveTimesheetBreakContext,
} from "./timesheet-act-break-validation";
import {
  formatTimesheetProjectDisplayName,
  type TimesheetProject,
} from "./timesheet-options";
import {
  migrateActivityToLineItem,
  syncLineItemFields,
} from "./timesheet-line-items";

export type { TimesheetActivitySlot, TimesheetBreakSlot };

export interface SaveWorkerTimesheetInput {
  workerId: string;
  workDate: string;
  projectId: string | null;
  timesheetProject?: TimesheetProject | null;
  timesheetTaskName?: string | null;
  workerTrade?: string | null;
  activities: TimesheetActivitySlot[];
  breaks: TimesheetBreakSlot[];
  notes?: string | null;
  signatureDataUrl?: string | null;
  signatureUrl?: string | null;
  submit?: boolean;
  existingId?: string | null;
  workerState?: string | null;
}

function stripUndefined(row: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value !== undefined) next[key] = value;
  }
  return next;
}

function normalizeActivities(raw: unknown): TimesheetActivitySlot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const startTime = String(row.start_time ?? row.startTime ?? "06:30").slice(0, 5);
      const endTime = String(row.end_time ?? row.endTime ?? "14:30").slice(0, 5);
      const category = row.category ?? row.category;
      const durationMode = row.duration_mode ?? row.durationMode;
      const hours =
        row.hours != null && Number.isFinite(Number(row.hours))
          ? Number(row.hours)
          : null;

      return migrateActivityToLineItem({
        id: String(row.id ?? `activity-${startTime}`),
        startTime,
        endTime,
        label: String(row.label ?? "WORKING ON SITE").trim() || "WORKING ON SITE",
        category: category as TimesheetActivitySlot["category"],
        durationMode: durationMode as TimesheetActivitySlot["durationMode"],
        hours,
      });
    })
    .filter((item): item is TimesheetActivitySlot => item !== null);
}

function normalizeBreaks(raw: unknown): TimesheetBreakSlot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const startTime = String(row.start_time ?? row.startTime ?? "").slice(0, 5);
      const endTime = String(row.end_time ?? row.endTime ?? "").slice(0, 5);
      if (!startTime || !endTime) return null;
      return {
        id: String(row.id ?? `break-${startTime}`),
        startTime,
        endTime,
      } satisfies TimesheetBreakSlot;
    })
    .filter((item): item is TimesheetBreakSlot => item !== null);
}

export function mapTimesheetRow(row: Record<string, unknown>): WorkerTimesheet {
  const activities = normalizeActivities(row.activities);
  const breaks = normalizeBreaks(row.breaks);
  const firstActivity = activities[0];
  const lastActivity = activities[activities.length - 1];

  return {
    id: String(row.id),
    worker_id: String(row.worker_id),
    work_date:
      toTimesheetDateKey(
        row.work_date != null ? String(row.work_date) : null
      ) || String(row.work_date ?? ""),
    project_id: row.project_id ? String(row.project_id) : null,
    project_name: row.project_name ? String(row.project_name) : null,
    worker_trade: row.worker_trade ? String(row.worker_trade) : null,
    start_time: String(row.start_time ?? firstActivity?.startTime ?? "06:30").slice(0, 5),
    finish_time: String(row.finish_time ?? lastActivity?.endTime ?? "14:30").slice(0, 5),
    break_minutes: Number(row.break_minutes ?? 0) || 0,
    total_hours: Number(row.daily_total_hours ?? row.total_hours ?? 0) || 0,
    work_hours: row.work_hours != null ? Number(row.work_hours) : null,
    break_hours: row.break_hours != null ? Number(row.break_hours) : null,
    daily_total_hours:
      row.daily_total_hours != null
        ? Number(row.daily_total_hours)
        : Number(row.total_hours ?? 0) || 0,
    activities,
    breaks,
    signature_url: row.signature_url ? String(row.signature_url) : null,
    is_draft: Boolean(row.is_draft),
    submitted_at: row.submitted_at ? String(row.submitted_at) : null,
    overtime_hours: row.overtime_hours != null ? Number(row.overtime_hours) : undefined,
    notes: row.notes ? String(row.notes) : null,
    status: normalizeTimesheetStatus(
      row.status != null ? String(row.status) : "pending"
    ),
    myob_export_status: row.myob_export_status as WorkerTimesheet["myob_export_status"],
    myob_exported_at: row.myob_exported_at ? String(row.myob_exported_at) : null,
    approved_at: row.approved_at ? String(row.approved_at) : null,
    is_checked: Boolean(row.is_checked),
    checked_at: row.checked_at ? String(row.checked_at) : null,
    checked_by: row.checked_by ? String(row.checked_by) : null,
    leave_request_id: row.leave_request_id ? String(row.leave_request_id) : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function buildPayload(
  input: SaveWorkerTimesheetInput,
  projectId: string,
  projectName: string,
  totals: ReturnType<typeof calculateDailyTotalsFromSlots>,
  signatureUrl: string | null
): Record<string, unknown> {
  const now = new Date().toISOString();
  const firstActivity = input.activities[0];
  const lastActivity = input.activities[input.activities.length - 1];
  const isDraft = !input.submit;
  const status = input.submit ? "pending" : "draft";

  return sanitizeWritePayload(
    stripUndefined({
      worker_id: input.workerId,
      work_date: nullIfBlankDate(input.workDate) ?? input.workDate,
      project_id: projectId,
      project_name: projectName,
      worker_trade: input.workerTrade?.trim() || null,
      start_time: firstActivity?.startTime ?? "06:30",
      finish_time: lastActivity?.endTime ?? "14:30",
      break_minutes: Math.round(totals.breakHours * 60),
      total_hours: totals.dailyTotalHours,
      work_hours: totals.workHours,
      break_hours: totals.breakHours,
      daily_total_hours: totals.dailyTotalHours,
      activities: input.activities.map((row) => {
        const synced = syncLineItemFields(row);
        return {
          id: synced.id,
          start_time: synced.startTime,
          end_time: synced.endTime,
          label: synced.label,
          category: synced.category,
          duration_mode: synced.durationMode,
          hours: synced.hours,
        };
      }),
      breaks: input.breaks.map((row) => ({
        id: row.id,
        start_time: row.startTime,
        end_time: row.endTime,
      })),
      notes: nullIfBlank(input.notes),
      signature_url: input.submit ? signatureUrl : signatureUrl || null,
      is_draft: isDraft,
      status,
      submitted_at: input.submit ? now : null,
      updated_at: now,
    }),
    { requiredTextKeys: ["worker_id", "work_date"] }
  );
}

export const DUPLICATE_WORKED_TIMESHEET_MESSAGE =
  "A timesheet has already been submitted for this date.";

function rowEnteredByAdmin(row: Record<string, unknown>): boolean {
  const meta = row.form_metadata;
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return false;
  return (meta as { submitted_by_admin?: unknown }).submitted_by_admin === true;
}

export async function listOwnedTimesheetsForDate(
  db: SupabaseClient,
  workerId: string,
  workDate: string
): Promise<{
  error: string | null;
  rows: Array<WorkerTimesheet & { enteredByAdmin: boolean }>;
}> {
  const day = toTimesheetDateKey(workDate);
  if (!day) return { error: "A valid timesheet date is required.", rows: [] };

  const nextDay = addDaysToIsoDate(day, 1);
  const ranged = await db
    .from("worker_timesheets")
    .select("*")
    .eq("worker_id", workerId)
    .gte("work_date", day)
    .lt("work_date", nextDay);

  let data = ranged.data;
  let error = ranged.error;
  if (error) {
    const exact = await db
      .from("worker_timesheets")
      .select("*")
      .eq("worker_id", workerId)
      .eq("work_date", day);
    data = exact.data;
    error = exact.error;
  }

  if (error) return { error: error.message, rows: [] };

  const mapped = (data ?? []).map((row) => {
    const raw = row as Record<string, unknown>;
    return { ...mapTimesheetRow(raw), enteredByAdmin: rowEnteredByAdmin(raw) };
  });
  const rows = sameDayTimesheets(mapped, day) as typeof mapped;
  return { error: null, rows };
}

export async function commitOwnedWorkerTimesheet(
  db: SupabaseClient,
  input: {
    workerId: string;
    workDate: string;
    existingId?: string | null;
    activities: TimesheetActivitySlot[];
    notes?: string | null;
    dailyTotalHours: number;
    payload: Record<string, unknown>;
  }
): Promise<{ error: string | null; data: WorkerTimesheet | null }> {
  const payload: Record<string, unknown> = {
    ...input.payload,
    worker_id: input.workerId,
  };

  const weekendProbe = {
    id: input.existingId || "new",
    worker_id: input.workerId,
    work_date: input.workDate,
    project_id: null,
    project_name: null,
    start_time: "06:30",
    finish_time: "14:30",
    break_minutes: 0,
    total_hours: input.dailyTotalHours,
    daily_total_hours: input.dailyTotalHours,
    activities: input.activities,
    notes: input.notes ?? null,
    status: "pending",
  } as WorkerTimesheet;

  if (isWeekendIso(input.workDate) && !isWorkedTimesheetRow(weekendProbe)) {
    return { error: WEEKEND_LEAVE_TIMESHEET_MESSAGE, data: null };
  }

  if (input.existingId) {
    const existing = await db
      .from("worker_timesheets")
      .select("*")
      .eq("id", input.existingId)
      .maybeSingle();
    if (existing.error) return { error: existing.error.message, data: null };
    const row = existing.data as Record<string, unknown> | null;
    if (!row?.id || String(row.worker_id) !== input.workerId) {
      return { error: "Timesheet was not found for this worker.", data: null };
    }
    const mapped = mapTimesheetRow(row);
    if (normalizeTimesheetStatus(mapped.status) === "approved") {
      payload.status = "approved";
      payload.is_draft = false;
      if (!payload.submitted_at && mapped.submitted_at) {
        payload.submitted_at = mapped.submitted_at;
      }
    }
    if (!payload.signature_url && mapped.signature_url) {
      payload.signature_url = mapped.signature_url;
    }

    return writeWorkerTimesheetRow(db, payload, input.existingId, input.workerId);
  }

  const listed = await listOwnedTimesheetsForDate(db, input.workerId, input.workDate);
  if (listed.error) return { error: listed.error, data: null };

  const probe = {
    id: "new",
    worker_id: input.workerId,
    work_date: input.workDate,
    project_id: null,
    project_name: null,
    start_time: "06:30",
    finish_time: "14:30",
    break_minutes: 0,
    total_hours: input.dailyTotalHours,
    daily_total_hours: input.dailyTotalHours,
    activities: input.activities,
    notes: input.notes ?? null,
    status: "pending",
  } as WorkerTimesheet;

  if (isWorkedTimesheetRow(probe) && blocksNewWorkedTimesheet(listed.rows)) {
    return { error: DUPLICATE_WORKED_TIMESHEET_MESSAGE, data: null };
  }

  return writeWorkerTimesheetRow(db, payload, null, input.workerId);
}

async function writeWorkerTimesheetRow(
  db: SupabaseClient,
  initialPayload: Record<string, unknown>,
  existingId: string | null,
  workerId: string
): Promise<{ error: string | null; data: WorkerTimesheet | null }> {
  let payload = initialPayload;
  let lastError: string | null = null;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const query = existingId
      ? db
          .from("worker_timesheets")
          .update(payload)
          .eq("id", existingId)
          .eq("worker_id", workerId)
          .select("*")
          .single()
      : db.from("worker_timesheets").insert([payload]).select("*").single();
    const { data, error } = await query;
    if (!error && data) {
      return { error: null, data: mapTimesheetRow(data as Record<string, unknown>) };
    }
    lastError = error?.message ?? lastError;
    const missing = error ? parseMissingColumnFromError(error.message) : null;
    if (
      error &&
      missing &&
      missing in payload &&
      (isSupabaseMissingColumnError(error) ||
        isSupabaseSchemaOrConstraintError(toSupabaseRequestError(error)))
    ) {
      payload = stripMissingColumn(payload, missing);
      continue;
    }
    break;
  }

  return { error: lastError ?? "Failed to save timesheet.", data: null };
}

export async function saveWorkerTimesheetEntry(
  input: SaveWorkerTimesheetInput
): Promise<{ error: string | null; data: WorkerTimesheet | null }> {
  if (!input.projectId && !input.timesheetProject) {
    return { error: "Please select a project.", data: null };
  }

  const workDateError = validateTimesheetWorkDate(input.workDate);
  if (workDateError) {
    return { error: workDateError, data: null };
  }

  if (input.activities.length === 0) {
    return { error: "Add at least one daily entry.", data: null };
  }

  const syncedActivities = input.activities.map(syncLineItemFields);
  const totals = calculateDailyTotalsFromSlots(syncedActivities, input.breaks);

  if (input.submit) {
    const { workerState, payRuleName } = await resolveTimesheetBreakContext(
      supabase,
      input.workerId,
      input.workerState
    );
    const actBreakError = validateActBreakRequirement({
      workerState,
      payRuleName,
      submit: true,
      breaks: input.breaks,
      breakMinutes: Math.round(totals.breakHours * 60),
      breakHours: totals.breakHours,
      notes: input.notes,
      activities: syncedActivities,
    });
    if (actBreakError) {
      return { error: actBreakError, data: null };
    }
  }

  if (totals.dailyTotalHours <= 0 && input.submit) {
    return { error: "Daily total must be greater than 0 hours.", data: null };
  }

  if (
    input.submit &&
    !input.existingId &&
    !input.signatureDataUrl?.trim() &&
    !input.signatureUrl?.trim()
  ) {
    return { error: "Signature is required to submit.", data: null };
  }

  let projectId = input.projectId;
  let projectName = "General / Unassigned";

  if (input.timesheetProject) {
    projectId = input.timesheetProject.id;
    projectName = formatTimesheetProjectDisplayName(input.timesheetProject);
  } else if (projectId) {
    if (!isProjectUuid(projectId)) {
      const resolved = await resolveProjectId(projectId);
      if (resolved.error || !resolved.id) {
        return { error: resolved.error ?? "Invalid project selected.", data: null };
      }
      projectId = resolved.id;
    }
    projectName = getProjectDisplayName(projectId) || projectName;
  }

  if (!projectId) {
    return { error: "Please select a project.", data: null };
  }
  let signatureUrl = input.signatureUrl?.trim() || null;

  if (input.signatureDataUrl?.trim()) {
    const { uploadWorkerSignature } = await import("./worker-doc-upload");
    signatureUrl =
      (await uploadWorkerSignature(
        input.signatureDataUrl,
        `timesheets/${input.workerId}/${input.workDate}-${Date.now()}.png`
      )) || input.signatureDataUrl.trim();
  }

  const fullPayload = buildPayload(
    {
      ...input,
      activities: syncedActivities,
      workerTrade: input.timesheetTaskName?.trim() || input.workerTrade,
    },
    projectId,
    projectName,
    totals,
    signatureUrl
  );

  if (!isSupabaseConfigured()) {
    return {
      error: "Timesheets require Supabase configuration.",
      data: mapTimesheetRow({ id: `local-${Date.now()}`, ...fullPayload }),
    };
  }

  if (typeof window !== "undefined") {
    const { browserAuthHeaders } = await import("./browser-auth-headers");
    const headers = await browserAuthHeaders();
    const response = await fetch("/api/worker/timesheets", {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: JSON.stringify({
        workerId: input.workerId,
        workDate: input.workDate,
        existingId: input.existingId ?? null,
        activities: syncedActivities,
        notes: input.notes ?? null,
        dailyTotalHours: totals.dailyTotalHours,
        payload: fullPayload,
      }),
    });
    const body = (await response.json().catch(() => null)) as {
      error?: string;
      timesheet?: WorkerTimesheet;
    } | null;
    if (!response.ok || !body?.timesheet) {
      return {
        error: body?.error ?? "Failed to save timesheet.",
        data: null,
      };
    }
    return { error: null, data: body.timesheet };
  }

  return commitOwnedWorkerTimesheet(supabase, {
    workerId: input.workerId,
    workDate: input.workDate,
    existingId: input.existingId,
    activities: syncedActivities,
    notes: input.notes,
    dailyTotalHours: totals.dailyTotalHours,
    payload: fullPayload,
  });
}

export function sumPayWeekDailyHours(
  timesheets: WorkerTimesheet[],
  startIso: string,
  endIso: string
): number {
  const startKey = toTimesheetDateKey(startIso);
  const endKey = toTimesheetDateKey(endIso);
  return timesheets
    .filter((row) => {
      const workKey = toTimesheetDateKey(row.work_date);
      return Boolean(workKey) && workKey >= startKey && workKey <= endKey;
    })
    .reduce(
      (sum, row) =>
        sum + Number(row.daily_total_hours ?? row.total_hours ?? 0),
      0
    );
}

export function getTodayTimesheetEntry(
  timesheets: WorkerTimesheet[],
  workDate: string
): WorkerTimesheet | null {
  const target = toTimesheetDateKey(workDate);
  return (
    timesheets.find(
      (row) =>
        toTimesheetDateKey(row.work_date) === target &&
        (row.is_draft || isTimesheetPending(row.status))
    ) ??
    timesheets.find((row) => toTimesheetDateKey(row.work_date) === target) ??
    null
  );
}
