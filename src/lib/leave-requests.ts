import { fetchWorkerById, supabase, isSupabaseConfigured, type Worker } from "./supabase";
import type { LeaveRequest, LeaveRequestStatus, LeaveType } from "./supabase";
import { getProjectDisplayName, resolveProjectId } from "./project-resolver";
import { formatDateOnly } from "./scheduler-utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatSupabaseErrorMessage,
  isSupabaseMissingColumnError,
  isSupabaseRlsError,
  isSupabaseSchemaOrConstraintError,
  toSupabaseRequestError,
  type SupabaseRequestError,
} from "./supabase-errors";
import { fetchWorkerProfileDisplayName } from "./worker-profile-lookup";
import {
  filterRowsByOrganisation,
  isDemoOrganisationScopeBlocked,
  isOrganisationColumnMissing,
  resolveActiveOrganisationId,
  withOrganisationScope,
} from "./tenant-scope";
import {
  nullIfBlank,
  parseMissingColumnFromError,
  sanitizeWritePayload,
  stripMissingColumn,
} from "./form-payload-utils";
import {
  syncApprovedLeaveDailyCalendarEvents,
  syncPendingLeaveCalendarEvent,
} from "./worker-calendar-events";
import { broadcastLeaveRequestsUpdated } from "./leave-events";
import type { WorkerCalendarEvent } from "./worker-calendar-events";
import { WORKER_CALENDAR_EVENTS_TABLE } from "./supabase-schema-cache";
import { resolveLeaveCalendarPresentation } from "./leave-type-calendar";
import {
  formatLeaveTimesheetApprovalToast,
  generateTimesheetsForApprovedLeave,
} from "./leave-timesheet-generator";
import {
  deductApprovedLeaveBalance,
  resolveLeaveDeductionForWorker,
} from "./leave-balance-ledger";
import { serializeLeaveBreakdown } from "./leave-deduction-engine";

export const LEAVE_REQUESTS_TABLE = "leave_requests";

export type LeaveWorkerRef = Pick<
  Worker,
  "full_name" | "name" | "first_name" | "last_name" | "worker_name"
>;

export interface SubmitLeaveRequestInput {
  workerId: string;
  projectId?: string | null;
  firstDate: string;
  lastDate: string;
  numberOfDays: number;
  reason: string;
  signatureUrl: string | null;
  leaveType?: LeaveType | string | null;
  workerName?: string;
  worker?: LeaveWorkerRef | null;
  calendarBreakdown?: Record<string, unknown> | null;
}

export function resolveWorkerName(
  worker?: LeaveWorkerRef | null,
  explicitName?: string | null
): string {
  const fromExplicit = explicitName?.trim();
  if (fromExplicit) return fromExplicit;

  const fromFirstLast = `${worker?.first_name || ""} ${worker?.last_name || ""}`.trim();
  if (fromFirstLast) return fromFirstLast;

  return (
    worker?.full_name?.trim() ||
    worker?.name?.trim() ||
    worker?.worker_name?.trim() ||
    "Worker"
  );
}

/**
 * Exact leave_requests.leave_type literals from LeaveType (src/lib/supabase.ts)
 * and leave_requests_leave_type_check. Live rows use these title-case strings
 * (e.g. "Annual Leave") — do not downcase or shorten them.
 */
export const ALLOWED_LEAVE_TYPES = [
  "Sick Leave",
  "Personal Leave",
  "Carers Leave",
  "Annual Leave",
  "Leave",
  "Leave without pay",
  "RDO",
  "Flexi RDO",
  "Public Holiday",
  "Sick",
] as const satisfies ReadonlyArray<LeaveType>;

/**
 * Strict insert set for direct calendar leave — matches LeaveType / live CHECK
 * values proven in production (existing row: "Annual Leave"). Omits legacy
 * short aliases "Sick" / "Leave" that some live constraints reject.
 */
export const LEAVE_REQUEST_DB_LEAVE_TYPES = [
  "Annual Leave",
  "Sick Leave",
  "Personal Leave",
  "Carers Leave",
  "Leave without pay",
  "RDO",
  "Flexi RDO",
  "Public Holiday",
] as const satisfies ReadonlyArray<LeaveType>;

export type LeaveRequestDbLeaveType =
  (typeof LEAVE_REQUEST_DB_LEAVE_TYPES)[number];

/** Direct calendar leave dropdown: value === exact DB leave_type literal. */
export const DIRECT_LEAVE_TYPE_OPTIONS = [
  { value: "Annual Leave", label: "Annual Leave" },
  { value: "Sick Leave", label: "Sick Leave" },
  { value: "Personal Leave", label: "Personal Leave" },
  { value: "Carers Leave", label: "Carers Leave" },
  { value: "Leave without pay", label: "Leave without pay" },
  { value: "RDO", label: "RDO" },
  { value: "Flexi RDO", label: "Flexi RDO" },
  { value: "Public Holiday", label: "Public Holiday" },
] as const satisfies ReadonlyArray<{
  value: LeaveRequestDbLeaveType;
  label: string;
}>;

/** Dropdown options for leave request forms and filters. */
export const LEAVE_TYPE_FORM_OPTIONS = [
  "Annual Leave",
  "Personal Leave",
  "Carers Leave",
  "Sick Leave",
  "RDO",
  "Flexi RDO",
  "Leave without pay",
  "Public Holiday",
] as const satisfies ReadonlyArray<LeaveRequestDbLeaveType>;

export type SanitizedLeaveType = (typeof ALLOWED_LEAVE_TYPES)[number];

/**
 * Map UI / modal labels to values that satisfy leave_requests_leave_type_check.
 */
export function sanitizeLeaveType(leaveType?: string | null): SanitizedLeaveType {
  const raw = String(leaveType ?? "Annual Leave")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  if (!raw) return "Annual Leave";

  if (raw.includes("sick")) return "Sick Leave";
  if (raw.includes("carer")) return "Carers Leave";
  if (raw.includes("personal")) return "Personal Leave";
  if (raw.includes("public holiday") || (raw.includes("public") && raw.includes("holiday"))) {
    return "Public Holiday";
  }
  if (raw.includes("annual") || (raw.includes("holiday") && !raw.includes("public"))) {
    return "Annual Leave";
  }
  if (raw === "leave") return "Leave";
  if (raw.includes("without pay") || raw.includes("unpaid")) return "Leave without pay";
  if (raw.includes("flexi") && raw.includes("rdo")) return "Flexi RDO";
  if (raw === "rdo") return "RDO";

  if (raw === "sick leave") return "Sick Leave";
  if (raw === "personal leave") return "Personal Leave";
  if (raw === "carers leave") return "Carers Leave";
  if (raw === "personal/carers leave") return "Personal Leave";

  return "Annual Leave";
}

/**
 * Coerce any UI label to an exact leave_requests.leave_type CHECK value.
 * Prefer title-case literals ("Sick Leave", not "Sick" / "sick").
 */
export function toLeaveRequestDbLeaveType(
  leaveType?: string | null
): LeaveRequestDbLeaveType {
  const trimmed = String(leaveType ?? "").trim();
  if (
    (LEAVE_REQUEST_DB_LEAVE_TYPES as readonly string[]).includes(trimmed)
  ) {
    return trimmed as LeaveRequestDbLeaveType;
  }

  const sanitized = sanitizeLeaveType(trimmed);
  if (
    (LEAVE_REQUEST_DB_LEAVE_TYPES as readonly string[]).includes(sanitized)
  ) {
    return sanitized as LeaveRequestDbLeaveType;
  }

  // Legacy short aliases → title-case CHECK values
  if (sanitized === "Sick") return "Sick Leave";
  if (sanitized === "Leave") return "Annual Leave";
  return "Annual Leave";
}

export function leaveRequestDbLeaveTypeLabel(
  leaveType: LeaveRequestDbLeaveType
): string {
  return (
    DIRECT_LEAVE_TYPE_OPTIONS.find((option) => option.value === leaveType)
      ?.label ?? leaveType
  );
}

function buildDayCountFields(daysCount: number) {
  return {
    total_days: daysCount,
    number_of_days: daysCount,
    days: daysCount,
    duration_days: daysCount,
  };
}

function stripNullishFields(row: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value !== undefined && value !== null) {
      next[key] = value;
    }
  }
  return next;
}

function sanitizeOptionalText(value?: string | null): string | null {
  const trimmed = String(value ?? "").trim();
  return trimmed || null;
}

function omitFields(
  row: Record<string, unknown>,
  fields: string[]
): Record<string, unknown> {
  const next = { ...row };
  for (const field of fields) {
    delete next[field];
  }
  return next;
}

const LEAVE_REQUEST_WRITE_COLUMNS = new Set([
  "worker_id",
  "worker_name",
  "leave_type",
  "start_date",
  "first_date",
  "end_date",
  "last_date",
  "total_days",
  "number_of_days",
  "days",
  "duration_days",
  "effective_days_deducted",
  "calendar_breakdown",
  "reason",
  "notes",
  "signature_url",
  "status",
  "project_id",
  "project_name",
]);

const ASSIGNED_PROJECT_PAYLOAD_KEYS = new Set([
  "assigned_project",
  "assignedproject",
  "assigned_project_id",
  "assigned_project_ids",
  "assigned_project_name",
]);

function normalizeLeavePayloadKey(key: string): string {
  return key.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/** Leave requests must never send worker/plant assigned-project fields. */
function stripAssignedProjectFields(
  row: Record<string, unknown>
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (ASSIGNED_PROJECT_PAYLOAD_KEYS.has(normalizeLeavePayloadKey(key))) {
      continue;
    }
    next[key] = value;
  }
  return next;
}

function pickLeaveRequestWriteColumns(
  row: Record<string, unknown>
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(stripAssignedProjectFields(row))) {
    if (LEAVE_REQUEST_WRITE_COLUMNS.has(key)) {
      next[key] = value;
    }
  }
  return next;
}

function parseLeaveMissingColumn(message: string): string | null {
  const parsed = parseMissingColumnFromError(message);
  if (parsed) return normalizeLeavePayloadKey(parsed);

  const spaced = message.match(
    /column\s+([A-Za-z][A-Za-z0-9_ ]*?)\s+does not exist/i
  );
  if (spaced?.[1]) {
    return normalizeLeavePayloadKey(spaced[1]);
  }

  const humanized = message.match(
    /could not find the ['"]?([A-Za-z][A-Za-z0-9_ ]*?)['"]? column/i
  );
  if (humanized?.[1]) {
    return normalizeLeavePayloadKey(humanized[1]);
  }

  return null;
}

function normalizeLeaveStatus(value: unknown): LeaveRequestStatus {
  const status = String(value ?? "pending").trim().toLowerCase();
  if (status === "approved") return "approved";
  if (status === "declined" || status === "rejected") return "declined";
  return "pending";
}

/** Normalize DB row — accepts either first_date or start_date naming. */
export function normalizeLeaveRequestRow(
  row: Record<string, unknown>
): LeaveRequest {
  const firstDate = formatDateOnly(
    (row.first_date as string | undefined) ?? (row.start_date as string | undefined)
  );
  const lastDate = formatDateOnly(
    (row.last_date as string | undefined) ?? (row.end_date as string | undefined)
  );
  const reason = String(row.reason ?? row.notes ?? "").trim();
  const totalDays = Number(
    row.effective_days_deducted ??
      row.number_of_days ??
      row.total_days ??
      row.days ??
      row.duration_days ??
      0
  );

  return {
    id: String(row.id ?? ""),
    worker_id: String(row.worker_id ?? ""),
    worker_name: row.worker_name ? String(row.worker_name) : null,
    project_id: row.project_id ? String(row.project_id) : null,
    first_date: firstDate,
    last_date: lastDate,
    number_of_days: totalDays,
    effective_days_deducted:
      row.effective_days_deducted != null
        ? Number(row.effective_days_deducted)
        : totalDays,
    calendar_breakdown:
      row.calendar_breakdown && typeof row.calendar_breakdown === "object"
        ? (row.calendar_breakdown as Record<string, unknown>)
        : null,
    reason,
    signature_url: row.signature_url ? String(row.signature_url) : null,
    status: normalizeLeaveStatus(row.status),
    leave_type: row.leave_type ? (String(row.leave_type) as LeaveType) : null,
    schedule_entry_id: row.schedule_entry_id ? String(row.schedule_entry_id) : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

export function getLeaveStartDate(
  row: Pick<LeaveRequest, "first_date"> | Record<string, unknown>
): string {
  if ("first_date" in row && row.first_date) {
    return formatDateOnly(row.first_date as string);
  }
  return formatDateOnly((row as Record<string, unknown>).start_date as string);
}

export function getLeaveEndDate(
  row: Pick<LeaveRequest, "last_date"> | Record<string, unknown>
): string {
  if ("last_date" in row && row.last_date) {
    return formatDateOnly(row.last_date as string);
  }
  return formatDateOnly((row as Record<string, unknown>).end_date as string);
}

export function getLeaveReason(
  row: Pick<LeaveRequest, "reason"> | Record<string, unknown>
): string {
  if ("reason" in row && row.reason) {
    return String(row.reason).trim();
  }
  return String((row as Record<string, unknown>).notes ?? "").trim();
}

function resolveLeaveProjectFields(projectId?: string | null): {
  project_id: string | null;
  project_name: string | null;
} {
  const trimmed = sanitizeOptionalText(projectId);
  const projectUuid = trimmed && isProjectUuid(trimmed) ? trimmed : null;
  if (!projectUuid) {
    // Non-UUID / unresolved values are handled by resolveWorkerLeaveProject
    // before insert; never reject leave saves for project shape here.
    return { project_id: null, project_name: null };
  }
  return {
    project_id: projectUuid,
    project_name: getProjectDisplayName(projectUuid)?.trim() || null,
  };
}

function normalizeWritableLeaveStatus(
  status?: string | null
): "pending" | "approved" {
  return String(status ?? "pending").trim().toLowerCase() === "approved"
    ? "approved"
    : "pending";
}

function buildDualDateLeavePayload(
  input: SubmitLeaveRequestInput & {
    projectId?: string | null;
    workerName: string;
    status?: string | null;
  }
) {
  const startDateStr = formatDateOnly(input.firstDate);
  const endDateStr = formatDateOnly(input.lastDate);
  const reasonText = input.reason.trim() || "";
  const calculatedDays = input.numberOfDays > 0 ? input.numberOfDays : 1;
  const leaveType = toLeaveRequestDbLeaveType(input.leaveType);
  const { project_id, project_name } = resolveLeaveProjectFields(input.projectId);
  const status = normalizeWritableLeaveStatus(input.status);

  return pickLeaveRequestWriteColumns(
    sanitizeWritePayload(
      stripAssignedProjectFields(
        stripNullishFields({
          worker_id: input.workerId,
          worker_name: input.workerName,
          leave_type: leaveType,
          start_date: startDateStr,
          first_date: startDateStr,
          end_date: endDateStr,
          last_date: endDateStr,
          ...buildDayCountFields(calculatedDays),
          effective_days_deducted: calculatedDays,
          calendar_breakdown: input.calendarBreakdown ?? null,
          reason: reasonText,
          notes: reasonText,
          signature_url: nullIfBlank(input.signatureUrl),
          status,
          project_id,
          project_name,
        })
      ),
      {
        omitKeys: [
          "assigned_project",
          "Assigned project",
          "assigned_project_id",
          "assigned_project_ids",
          "assigned_project_name",
        ],
        requiredTextKeys: ["worker_id", "worker_name"],
      }
    )
  );
}

function buildMinimalSafeLeavePayload(payload: Record<string, unknown>) {
  return pickLeaveRequestWriteColumns(
    stripNullishFields({
      worker_id: payload.worker_id,
      worker_name: payload.worker_name || "Worker",
      start_date: payload.start_date,
      end_date: payload.end_date,
      leave_type: toLeaveRequestDbLeaveType(
        payload.leave_type as string | null | undefined
      ),
      status: normalizeWritableLeaveStatus(payload.status as string | null | undefined),
      reason: payload.reason ?? payload.notes ?? "Admin leave",
    })
  );
}

async function insertLeaveRequestRow(
  payload: Record<string, unknown>,
  client: SupabaseClient = supabase
): Promise<{ data: LeaveRequest | null; error: SupabaseRequestError | null }> {
  try {
    const { data, error } = await client
      .from(LEAVE_REQUESTS_TABLE)
      .insert([pickLeaveRequestWriteColumns(stripAssignedProjectFields(payload))])
      .select("*")
      .maybeSingle();

    if (!error && data) {
      return {
        data: normalizeLeaveRequestRow(data as Record<string, unknown>),
        error: null,
      };
    }

    if (!error && !data) {
      return {
        data: null,
        error: {
          message:
            "Leave insert returned no row (often RLS blocking select after insert).",
          code: "PGRST116",
          details: "",
          hint: "Use the admin/service-role path or apply migration 207 manager RLS.",
        },
      };
    }

    return { data: null, error: toSupabaseRequestError(error) };
  } catch (error) {
    console.error(
      "Error saving leave request (exception):",
      JSON.stringify(error, null, 2),
      error
    );
    const message = error instanceof Error ? error.message : "Unknown insert error";
    return {
      data: null,
      error: { message, code: "", details: "", hint: "" },
    };
  }
}

/**
 * Resilient insert — full alias payload, strip optional project fields, then minimal safe fallback.
 */
export async function insertLeaveRequestResilient(
  input: SubmitLeaveRequestInput & {
    projectId?: string | null;
    workerName: string;
    /** Defaults to pending. Bulk admin leave should pass "approved". */
    status?: "pending" | "approved" | string | null;
    /** Optional write client (service-role) for admin bulk leave. */
    client?: SupabaseClient;
  }
): Promise<{ error: string | null; data: LeaveRequest | null }> {
  if (!isSupabaseConfigured()) {
    return { error: "Supabase is not configured.", data: null };
  }

  const writeClient = input.client ?? supabase;
  const fullPayload = pickLeaveRequestWriteColumns(buildDualDateLeavePayload(input));
  const withoutProjectPayload = omitFields(fullPayload, ["project_id", "project_name"]);
  const minimalPayload = buildMinimalSafeLeavePayload(fullPayload);

  const attempts: Record<string, unknown>[] = [
    fullPayload,
    withoutProjectPayload,
    minimalPayload,
  ];

  let lastError: SupabaseRequestError | null = null;

  for (const attempt of attempts) {
    let currentPayload = stripAssignedProjectFields(attempt);

    for (let retry = 0; retry <= LEAVE_REQUEST_WRITE_COLUMNS.size + 1; retry += 1) {
      const result = await insertLeaveRequestRow(currentPayload, writeClient);
      if (result.data) {
        return { error: null, data: result.data };
      }

      lastError = result.error ?? lastError;
      console.error(
        "Error saving leave request:",
        JSON.stringify(result.error, null, 2),
        result.error
      );

      // RLS cannot be fixed by stripping columns — surface immediately.
      if (isSupabaseRlsError(result.error)) {
        return {
          error: formatSupabaseErrorMessage(
            result.error,
            "Failed to save leave request (RLS denied)."
          ),
          data: null,
        };
      }

      const missingColumn = parseLeaveMissingColumn(result.error?.message ?? "");
      const assignedProjectError =
        missingColumn != null &&
        (ASSIGNED_PROJECT_PAYLOAD_KEYS.has(missingColumn) ||
          missingColumn === "assigned_project");
      if (assignedProjectError) {
        const stripped = omitFields(stripAssignedProjectFields(currentPayload), [
          "assigned_project",
          "assigned_project_id",
          "assigned_project_ids",
          "assigned_project_name",
          "project_id",
          "project_name",
        ]);
        if (Object.keys(stripped).join() !== Object.keys(currentPayload).join()) {
          currentPayload = stripped;
          continue;
        }
        // Payload never included assigned_project* — try next variant, keep error.
        break;
      }

      if (missingColumn && missingColumn in currentPayload) {
        currentPayload = stripAssignedProjectFields(
          stripMissingColumn(currentPayload, missingColumn)
        );
        continue;
      }

      if (!isSupabaseSchemaOrConstraintError(result.error)) {
        return {
          error: formatSupabaseErrorMessage(
            lastError,
            "Failed to save leave request."
          ),
          data: null,
        };
      }

      break;
    }
  }

  return {
    error: formatSupabaseErrorMessage(lastError, "Failed to save leave request."),
    data: null,
  };
}

async function resolveWorkerNameForSubmit(
  input: SubmitLeaveRequestInput
): Promise<string> {
  const fromInput = resolveWorkerName(input.worker, input.workerName);
  if (fromInput !== "Worker") return fromInput;

  try {
    const resolvedName = await fetchWorkerProfileDisplayName(
      input.workerId,
      "Worker"
    );
    if (resolvedName !== "Unknown Worker") {
      return resolvedName;
    }
  } catch (error) {
    console.warn("[leave-requests] Worker name lookup failed:", error);
  }

  return "Worker";
}

async function syncCalendarForLeaveRequest(input: {
  leaveRequest: LeaveRequest;
  workerId: string;
  workerName: string;
  projectId: string;
  startDate: string;
  endDate: string;
  notes: string;
}): Promise<void> {
  try {
    await syncPendingLeaveCalendarEvent({
      leaveRequestId: input.leaveRequest.id,
      workerId: input.workerId,
      workerName: input.workerName,
      projectId: input.projectId,
      projectName: getProjectDisplayName(input.projectId) ?? "Project",
      startDate: input.startDate,
      endDate: input.endDate,
      notes: input.notes,
      leaveType: input.leaveRequest.leave_type,
    });
  } catch (syncError) {
    console.warn("[leave-requests] Calendar sync failed (non-blocking):", syncError);
  }
}

function isProjectUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value.trim()
  );
}

/** Submit a worker leave request and sync the pending calendar badge.
 *  Hired labour (`worker_category = hired_labour`) may submit the same as internal workers.
 */
export async function submitLeaveRequest(
  input: SubmitLeaveRequestInput
): Promise<{ error: string | null; data: LeaveRequest | null }> {
  if (!input.reason.trim()) {
    return { error: "Please provide a reason for leave.", data: null };
  }
  if (input.numberOfDays < 0) {
    return { error: "Last date must be on or after the first date.", data: null };
  }
  if (!input.firstDate || !input.lastDate || input.lastDate < input.firstDate) {
    return { error: "Last date must be on or after the first date.", data: null };
  }
  if (!input.signatureUrl) {
    return { error: "Please sign your leave request.", data: null };
  }

  let projectId = sanitizeOptionalText(input.projectId) ?? "";
  if (projectId && !isProjectUuid(projectId)) {
    const { id } = await resolveProjectId(projectId);
    projectId = id ?? "";
  }

  const workerName = await resolveWorkerNameForSubmit(input);

  if (!projectId) {
    const { resolveWorkerLeaveProject } = await import("./leave-project-resolution");
    const resolved = await resolveWorkerLeaveProject(
      input.worker ?? { id: input.workerId },
      null
    );
    projectId = resolved.projectId ?? "";
  }

  const insertResult = await insertLeaveRequestResilient({
    ...input,
    projectId,
    workerName,
  });

  if (insertResult.error || !insertResult.data) {
    return insertResult;
  }

  const leaveRow = insertResult.data;
  const startDate = getLeaveStartDate(leaveRow);
  const endDate = getLeaveEndDate(leaveRow);
  const notes = getLeaveReason(leaveRow);

  try {
    await syncCalendarForLeaveRequest({
      leaveRequest: leaveRow,
      workerId: input.workerId,
      workerName,
      projectId,
      startDate,
      endDate,
      notes,
    });
  } catch (syncError) {
    console.warn(
      "[leave-requests] Calendar sync failed after submit (non-blocking):",
      syncError
    );
  }

  return { error: null, data: leaveRow };
}

/** @alias submitLeaveRequest */
export const insertLeaveRequest = submitLeaveRequest;

export async function fetchLeaveRequestsNormalized(options?: {
  workerId?: string;
  projectId?: string;
  status?: LeaveRequestStatus;
}): Promise<LeaveRequest[]> {
  if (!isSupabaseConfigured()) return [];

  const orgId = resolveActiveOrganisationId();
  let query = supabase.from(LEAVE_REQUESTS_TABLE).select("*");
  query = withOrganisationScope(query, orgId);
  query = query.order("created_at", {
    ascending: false,
  });

  if (options?.workerId) {
    query = query.eq("worker_id", options.workerId);
  }
  if (options?.status) {
    query = query.eq("status", options.status);
  }
  if (options?.projectId) {
    query = query.eq("project_id", options.projectId);
  }

  let { data, error } = await query;

  if (error && isDemoOrganisationScopeBlocked(error.message, orgId)) {
    return [];
  }
  if (error && isOrganisationColumnMissing(error.message)) {
    let retry = supabase.from(LEAVE_REQUESTS_TABLE).select("*").order("created_at", {
      ascending: false,
    });
    if (options?.workerId) {
      retry = retry.eq("worker_id", options.workerId);
    }
    if (options?.status) {
      retry = retry.eq("status", options.status);
    }
    if (options?.projectId) {
      retry = retry.eq("project_id", options.projectId);
    }
    const retried = await retry;
    data = retried.data;
    error = retried.error;
  }

  if (error) {
    if (!error.message.toLowerCase().includes("leave_requests")) {
      console.error("Failed to fetch leave requests:", error.message);
    }
    return [];
  }

  return filterRowsByOrganisation(data ?? [], orgId).map((row) =>
    normalizeLeaveRequestRow(row as Record<string, unknown>)
  );
}

export function isLeaveRequestPending(status: unknown): boolean {
  return String(status ?? "")
    .trim()
    .toLowerCase() === "pending";
}

export function isLeaveRequestApproved(status: unknown): boolean {
  return String(status ?? "")
    .trim()
    .toLowerCase() === "approved";
}

export async function fetchLeaveRequestById(
  leaveRequestId: string
): Promise<LeaveRequest | null> {
  if (!isSupabaseConfigured()) return null;

  const { data, error } = await supabase
    .from(LEAVE_REQUESTS_TABLE)
    .select("*")
    .eq("id", leaveRequestId)
    .maybeSingle();

  if (error || !data) return null;
  return normalizeLeaveRequestRow(data as Record<string, unknown>);
}

export async function fetchPendingLeaveRequests(options?: {
  workerId?: string;
  projectId?: string;
}): Promise<LeaveRequest[]> {
  if (!isSupabaseConfigured()) return [];

  let query = supabase
    .from(LEAVE_REQUESTS_TABLE)
    .select("*")
    .order("created_at", { ascending: false });

  if (options?.workerId) {
    query = query.eq("worker_id", options.workerId);
  }

  if (options?.projectId) {
    query = query.or(`project_id.eq.${options.projectId},project_id.is.null`);
  }

  const { data, error } = await query;

  if (error) {
    console.error("Failed to fetch pending leave requests:", error.message);
    return [];
  }

  return (data ?? [])
    .map((row) => normalizeLeaveRequestRow(row as Record<string, unknown>))
    .filter((row) => isLeaveRequestPending(row.status));
}

/** All leave requests for a project dashboard (includes unscoped project_id rows). */
export async function fetchProjectLeaveRequests(projectId: string): Promise<LeaveRequest[]> {
  if (!isSupabaseConfigured()) return [];

  const { data, error } = await supabase
    .from(LEAVE_REQUESTS_TABLE)
    .select("*")
    .or(`project_id.eq.${projectId},project_id.is.null`)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Failed to fetch project leave requests:", error.message);
    return [];
  }

  return (data ?? []).map((row) =>
    normalizeLeaveRequestRow(row as Record<string, unknown>)
  );
}

const LEAVE_REQUEST_CALENDAR_SELECT =
  "id, worker_id, worker_name, leave_type, status, start_date, end_date, first_date, last_date, number_of_days, total_days, days, duration_days, effective_days_deducted, reason, notes, project_id, project_name, signature_url, schedule_entry_id, created_at";

/** Pending + approved leave requests overlapping a calendar date range. */
export async function fetchLeaveRequestsForCalendarRange(
  startDate: string,
  endDate: string,
  options?: { projectId?: string }
): Promise<LeaveRequest[]> {
  if (!isSupabaseConfigured()) return [];

  const rangeStart = formatDateOnly(startDate);
  const rangeEnd = formatDateOnly(endDate);
  if (!rangeStart || !rangeEnd) return [];

  // Prefer server-side overlap on start_date/end_date; fall back to first/last,
  // then finally client filter only if columns are missing.
  const buildQuery = (dateStartCol: string, dateEndCol: string) => {
    let query = supabase
      .from(LEAVE_REQUESTS_TABLE)
      .select(LEAVE_REQUEST_CALENDAR_SELECT)
      .in("status", ["pending", "Pending", "approved", "Approved"])
      .lte(dateStartCol, rangeEnd)
      .gte(dateEndCol, rangeStart)
      .order("created_at", { ascending: false });

    if (options?.projectId) {
      query = query.or(`project_id.eq.${options.projectId},project_id.is.null`);
    }
    return query;
  };

  let { data, error } = await buildQuery("start_date", "end_date");

  if (error && isSupabaseMissingColumnError(error)) {
    ({ data, error } = await buildQuery("first_date", "last_date"));
  }

  if (error) {
    // Last resort: limited select without date filter, then filter client-side.
    const fallback = await supabase
      .from(LEAVE_REQUESTS_TABLE)
      .select(LEAVE_REQUEST_CALENDAR_SELECT)
      .in("status", ["pending", "Pending", "approved", "Approved"])
      .order("created_at", { ascending: false })
      .limit(2000);
    if (fallback.error) {
      console.error(
        "Failed to fetch calendar leave requests:",
        fallback.error.message
      );
      return [];
    }
    data = fallback.data;
  }

  return (data ?? [])
    .map((row) => normalizeLeaveRequestRow(row as Record<string, unknown>))
    .filter((row) => {
      if (!isLeaveRequestPending(row.status) && !isLeaveRequestApproved(row.status)) {
        return false;
      }
      const leaveStart = getLeaveStartDate(row);
      const leaveEnd = getLeaveEndDate(row);
      return leaveStart <= rangeEnd && leaveEnd >= rangeStart;
    });
}

const PENDING_STATUS_VARIANTS = ["pending", "Pending"];
const APPROVED_STATUS_VALUES = ["approved", "Approved"];
const REJECTED_STATUS_VALUES = ["declined", "Declined", "rejected", "Rejected"];

async function updateLeaveRequestStatusResilient(
  leaveRequestId: string,
  statusValues: string[],
  extraFields: Record<string, unknown> = {}
): Promise<{ error: string | null }> {
  let lastError: SupabaseRequestError | null = null;

  for (const statusValue of statusValues) {
    const payload = {
      ...extraFields,
      status: statusValue,
      updated_at: new Date().toISOString(),
    };

    for (const pendingStatus of PENDING_STATUS_VARIANTS) {
      const { error } = await supabase
        .from(LEAVE_REQUESTS_TABLE)
        .update(payload)
        .eq("id", leaveRequestId)
        .eq("status", pendingStatus);

      if (!error) return { error: null };
      lastError = toSupabaseRequestError(error);
    }

    const { error: openUpdateError } = await supabase
      .from(LEAVE_REQUESTS_TABLE)
      .update(payload)
      .eq("id", leaveRequestId);

    if (!openUpdateError) return { error: null };
    lastError = toSupabaseRequestError(openUpdateError);
  }

  return { error: lastError?.message ?? "Failed to update leave request status." };
}

async function updateLeaveRequestStatusDirect(
  requestId: string,
  statusValues: string[]
): Promise<{ error: string | null }> {
  let lastError: SupabaseRequestError | null = null;

  for (const status of statusValues) {
    for (const payload of [
      { status },
      { status, updated_at: new Date().toISOString() },
    ]) {
      const { error } = await supabase
        .from(LEAVE_REQUESTS_TABLE)
        .update(payload)
        .eq("id", requestId);

      if (!error) return { error: null };

      lastError = toSupabaseRequestError(error);
      if (isSupabaseMissingColumnError(error) && "updated_at" in payload) {
        continue;
      }
      if (!isSupabaseSchemaOrConstraintError(error)) {
        console.error("Error updating leave request status:", error);
      }
    }
  }

  return { error: lastError?.message ?? "Failed to update leave request status." };
}

async function upsertApprovedLeaveCalendarEventDirect(input: {
  requestId: string;
  workerId: string;
  startDate: string;
  endDate: string;
  leaveType?: string | null;
}): Promise<void> {
  const startDate = formatDateOnly(input.startDate);
  const endDate = formatDateOnly(input.endDate);
  const presentation = resolveLeaveCalendarPresentation({
    leaveType: input.leaveType,
    status: "approved",
  });

  const fullPayload = stripNullishFields({
    worker_id: input.workerId,
    event_type: presentation.event_type,
    display_code: presentation.display_code,
    bg_color: presentation.bg_color,
    text_color: presentation.text_color,
    leave_status: presentation.leave_status,
    leave_kind: presentation.leave_kind,
    start_date: startDate,
    end_date: endDate,
    is_full_day: true,
    leave_request_id: input.requestId,
  });

  const withoutOptionalColumns = omitFields(fullPayload, [
    "leave_request_id",
    "leave_status",
    "leave_kind",
  ]);

  const corePayload = stripNullishFields({
    worker_id: input.workerId,
    event_type: presentation.event_type,
    display_code: presentation.display_code,
    bg_color: presentation.bg_color,
    text_color: presentation.text_color,
    start_date: startDate,
    end_date: endDate,
    is_full_day: true,
  });

  const minimalPayload = stripNullishFields({
    worker_id: input.workerId,
    event_type: presentation.event_type === "RDO" ? "RDO" : "Leave",
    display_code: presentation.display_code,
    bg_color: presentation.bg_color,
    text_color: presentation.text_color,
    start_date: startDate,
    end_date: endDate,
    is_full_day: true,
  });

  const updatePayloads = [fullPayload, withoutOptionalColumns, corePayload, minimalPayload];

  try {
    const { data: byRequestRows, error: byRequestError } = await supabase
      .from(WORKER_CALENDAR_EVENTS_TABLE)
      .select("id")
      .eq("leave_request_id", input.requestId);

    if (!byRequestError && (byRequestRows?.length ?? 0) > 0) {
      for (const payload of updatePayloads) {
        const { error } = await supabase
          .from(WORKER_CALENDAR_EVENTS_TABLE)
          .update(payload)
          .eq("leave_request_id", input.requestId);

        if (!error) return;
        if (!isSupabaseMissingColumnError(error)) {
          console.warn("[leave-requests] Approved calendar update by leave_request_id failed:", error.message);
        }
      }
    }
  } catch {
    // leave_request_id column may be missing — fall through to worker/date matching
  }

  for (const payload of updatePayloads) {
    const { data, error } = await supabase
      .from(WORKER_CALENDAR_EVENTS_TABLE)
      .update(payload)
      .eq("worker_id", input.workerId)
      .eq("start_date", startDate)
      .eq("end_date", endDate)
      .select("id");

    if (!error && (data?.length ?? 0) > 0) return;
    if (error && !isSupabaseMissingColumnError(error)) {
      console.warn("[leave-requests] Approved calendar update by worker/date failed:", error.message);
    }
  }

  for (const payload of updatePayloads) {
    const { error } = await supabase.from(WORKER_CALENDAR_EVENTS_TABLE).insert([payload]);
    if (!error) return;
    if (!isSupabaseMissingColumnError(error)) {
      console.warn("[leave-requests] Approved calendar insert failed:", error.message);
      return;
    }
  }
}

async function deleteLeaveCalendarEventDirect(input: {
  requestId: string;
  workerId: string;
  startDate: string;
  endDate: string;
}): Promise<void> {
  const startDate = formatDateOnly(input.startDate);
  const endDate = formatDateOnly(input.endDate);

  let deletedByRequestId = false;

  try {
    const { data, error } = await supabase
      .from(WORKER_CALENDAR_EVENTS_TABLE)
      .delete()
      .eq("leave_request_id", input.requestId)
      .select("id");

    if (!error && (data?.length ?? 0) > 0) {
      deletedByRequestId = true;
    } else if (error && !isSupabaseMissingColumnError(error)) {
      console.warn(
        "[leave-requests] leave_request_id delete skipped:",
        error.message
      );
    }
  } catch {
    // Column missing or transient failure — use worker/date fallback below
  }

  if (deletedByRequestId) return;

  try {
    const { error: byRangeError } = await supabase
      .from(WORKER_CALENDAR_EVENTS_TABLE)
      .delete()
      .eq("worker_id", input.workerId)
      .gte("start_date", startDate)
      .lte("end_date", endDate)
      .in("event_type", ["Holiday Pending", "Holiday Approved", "Leave", "RDO"]);

    if (byRangeError && !isSupabaseMissingColumnError(byRangeError)) {
      console.warn("[leave-requests] Calendar delete by worker/date failed:", byRangeError.message);
    }
  } catch {
    // Best-effort cleanup only
  }
}

export interface LeaveApprovalResult {
  error: string | null;
  timesheetsGenerated?: number;
  toastMessage?: string | null;
}

/** Direct approve — update leave_requests + upsert calendar badge + leave timesheets. */
export async function approveLeaveRequestAction(input: {
  requestId: string;
  workerId: string;
  startDate: string;
  endDate: string;
}): Promise<LeaveApprovalResult> {
  if (!isSupabaseConfigured()) {
    return { error: "Supabase is not configured." };
  }

  try {
    const row = await fetchLeaveRequestById(input.requestId);
    const worker = await fetchWorkerById(input.workerId);
    const breakdown = worker
      ? await resolveLeaveDeductionForWorker({
          worker,
          startDate: input.startDate,
          endDate: input.endDate,
          leaveType: row?.leave_type,
        })
      : null;

    const extraFields = breakdown
      ? {
          effective_days_deducted: breakdown.effectiveDaysDeducted,
          number_of_days: breakdown.effectiveDaysDeducted,
          total_days: breakdown.effectiveDaysDeducted,
          calendar_breakdown: serializeLeaveBreakdown(breakdown),
        }
      : {};

    const statusUpdate = await updateLeaveRequestStatusResilient(
      input.requestId,
      APPROVED_STATUS_VALUES,
      extraFields
    );

    if (statusUpdate.error) {
      const fallback = await updateLeaveRequestStatusDirect(
        input.requestId,
        APPROVED_STATUS_VALUES
      );
      if (fallback.error) return fallback;
    }

    await syncApprovedLeaveDailyCalendarEvents({
      requestId: input.requestId,
      workerId: input.workerId,
      startDate: input.startDate,
      endDate: input.endDate,
      leaveType: row?.leave_type,
      classifiedDays: breakdown?.days,
    });

    if (breakdown) {
      const ledgerResult = await deductApprovedLeaveBalance({
        workerId: input.workerId,
        leaveRequestId: input.requestId,
        leaveType: row?.leave_type,
        breakdown,
      });
      if (ledgerResult.error) {
        console.warn(
          "[leave-requests] Leave balance deduction failed (non-blocking):",
          ledgerResult.error
        );
      }
    }

    const { resolveWorkerLeaveProject } = await import("./leave-project-resolution");
    const timesheetProject = await resolveWorkerLeaveProject(
      worker,
      row?.project_id
    );

    const timesheetResult = await generateTimesheetsForApprovedLeave({
      leaveRequestId: input.requestId,
      workerId: input.workerId,
      startDate: input.startDate,
      endDate: input.endDate,
      leaveType: row?.leave_type,
      projectId: timesheetProject.projectId,
      classifiedDays: breakdown?.days,
    });

    if (timesheetResult.error) {
      console.warn(
        "[leave-requests] Auto timesheet generation failed (non-blocking):",
        timesheetResult.error
      );
    }

    broadcastLeaveRequestsUpdated();
    return {
      error: null,
      timesheetsGenerated: timesheetResult.generated,
      toastMessage: formatLeaveTimesheetApprovalToast(
        timesheetResult.generated,
        row?.leave_type
      ),
    };
  } catch (err) {
    console.error("Approve failed:", err);
    return { error: err instanceof Error ? err.message : "Approve failed." };
  }
}

/** Direct reject — update leave_requests + remove calendar badge. */
export async function rejectLeaveRequestAction(input: {
  requestId: string;
  workerId: string;
  startDate: string;
  endDate: string;
}): Promise<{ error: string | null }> {
  if (!isSupabaseConfigured()) {
    return { error: "Supabase is not configured." };
  }

  try {
    const statusUpdate = await updateLeaveRequestStatusDirect(
      input.requestId,
      REJECTED_STATUS_VALUES
    );

    if (statusUpdate.error) {
      return statusUpdate;
    }

    await deleteLeaveCalendarEventDirect(input);
    broadcastLeaveRequestsUpdated();
    return { error: null };
  } catch (err) {
    console.error("Reject failed:", err);
    return { error: err instanceof Error ? err.message : "Reject failed." };
  }
}

export async function approveLeaveRequestWorkflow(input: {
  leaveRequestId: string;
  leaveType?: LeaveType | string | null;
}): Promise<LeaveApprovalResult> {
  if (!isSupabaseConfigured()) {
    return { error: "Supabase is not configured." };
  }

  const row = await fetchLeaveRequestById(input.leaveRequestId);
  if (!row) return { error: "Leave request not found." };
  if (!isLeaveRequestPending(row.status)) {
    return { error: "This leave request has already been reviewed." };
  }

  const result = await approveLeaveRequestAction({
    requestId: row.id,
    workerId: row.worker_id,
    startDate: getLeaveStartDate(row),
    endDate: getLeaveEndDate(row),
  });

  if (result.error) return result;

  const leaveType = sanitizeLeaveType(input.leaveType ?? row.leave_type ?? "Annual Leave");
  const projectId = row.project_id?.trim() || null;

  if (projectId) {
    const projectName = getProjectDisplayName(projectId) ?? "Project";
    const leaveStartDate = getLeaveStartDate(row);
    const leaveEndDate = getLeaveEndDate(row);

    const { error: scheduleError } = await supabase.from("worker_schedule").insert([
      {
        worker_id: row.worker_id,
        project_id: projectId,
        project_name: projectName,
        start_date: leaveStartDate,
        end_date: leaveEndDate,
        role_on_site: leaveType,
        schedule_kind: "leave",
        leave_request_id: row.id,
      },
    ]);

    if (scheduleError) {
      console.warn(
        "[leave-requests] Optional schedule insert failed during approval:",
        scheduleError.message
      );
    }
  }

  return {
    error: null,
    timesheetsGenerated: result.timesheetsGenerated,
    toastMessage: result.toastMessage,
  };
}

export async function rejectLeaveRequestWorkflow(
  leaveRequestId: string
): Promise<{ error: string | null }> {
  if (!isSupabaseConfigured()) {
    return { error: "Supabase is not configured." };
  }

  const row = await fetchLeaveRequestById(leaveRequestId);
  if (!row) return { error: "Leave request not found." };
  if (!isLeaveRequestPending(row.status)) {
    return { error: "This leave request has already been reviewed." };
  }

  return rejectLeaveRequestAction({
    requestId: row.id,
    workerId: row.worker_id,
    startDate: getLeaveStartDate(row),
    endDate: getLeaveEndDate(row),
  });
}

export function leaveRequestToCalendarEvent(
  request: LeaveRequest,
  workerName?: string | null
): WorkerCalendarEvent {
  const pending = isLeaveRequestPending(request.status);
  const approved = isLeaveRequestApproved(request.status);
  const presentation = resolveLeaveCalendarPresentation({
    leaveType: request.leave_type,
    status: pending ? "pending" : "approved",
  });

  return {
    id: `leave-request-${request.id}`,
    worker_id: request.worker_id,
    worker_name: workerName ?? null,
    project_id: request.project_id,
    project_name: request.project_id
      ? getProjectDisplayName(request.project_id)
      : null,
    event_type: pending
      ? presentation.event_type
      : approved
        ? presentation.event_type
        : "Leave",
    start_date: getLeaveStartDate(request),
    end_date: getLeaveEndDate(request),
    is_full_day: true,
    start_time: null,
    end_time: null,
    notes: getLeaveReason(request) || null,
    trade: null,
    display_code: presentation.display_code,
    bg_color: presentation.bg_color,
    text_color: presentation.text_color,
    leave_kind: presentation.leave_kind,
    leave_status: pending ? "Pending" : approved ? "Approved" : null,
    leave_request_id: request.id,
  };
}

export function mergeLeaveRequestsIntoCalendarEvents(
  calendarEvents: WorkerCalendarEvent[],
  leaveRequests: LeaveRequest[],
  workerNameById?: Map<string, string>
): WorkerCalendarEvent[] {
  const leaveRequestById = new Map(leaveRequests.map((row) => [row.id, row]));
  const seenLeaveRequestIds = new Set<string>();

  const merged = calendarEvents.map((event) => {
    if (!event.leave_request_id) return event;
    const request = leaveRequestById.get(event.leave_request_id);
    if (!request) return event;
    seenLeaveRequestIds.add(request.id);
    return leaveRequestToCalendarEvent(
      request,
      event.worker_name ?? workerNameById?.get(request.worker_id)
    );
  });

  for (const request of leaveRequests) {
    if (seenLeaveRequestIds.has(request.id)) continue;
    if (!isLeaveRequestPending(request.status) && !isLeaveRequestApproved(request.status)) {
      continue;
    }
    merged.push(
      leaveRequestToCalendarEvent(
        request,
        workerNameById?.get(request.worker_id) ?? null
      )
    );
  }

  return merged;
}
