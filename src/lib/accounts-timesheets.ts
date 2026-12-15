import {
  supabase,
  isSupabaseConfigured,
  type WorkerTimesheet,
  type MyobExportStatus,
  type TimesheetStatus,
  type LeaveRequest,
  type LeaveRequestStatus,
} from "./supabase";
import { handleSupabaseNetworkFetchError } from "./project-resolver";
import {
  filterRowsByOrganisation,
  isDemoOrganisationScopeBlocked,
  isOrganisationColumnMissing,
  resolveActiveOrganisationId,
  withOrganisationScope,
} from "./tenant-scope";
import { mapTimesheetRow } from "./timesheet-entries";
import {
  formatTimesheetHours,
  isTimesheetApproved,
  isTimesheetPending,
  normalizeTimesheetStatus,
} from "./timesheet-utils";
import { getWorkerDisplayName } from "./worker-utils";
import type { PayRateRule } from "./pay-rates-and-rules";
import {
  calculateTimesheetPay,
  formatPayCurrency,
  type TimesheetPayLineItem,
} from "./calculateTimesheetPay";
import { resolveTimesheetLineItems } from "./timesheet-line-items";
import {
  buildPayrollExportFilename,
  collectPayrollExportLines,
  injectActWeeklyLeadingHandLines,
  injectNswWeeklyAllowanceLines,
  buildPayrollMyobTxtFilename,
  buildPayrollReviewCsvFilename,
  buildPayrollTimesheetExportCsvFromLines,
  buildPayrollTimesheetExportMyobTxtFromLines,
  fetchPayrollCsvExportProjectLookups,
  resolvePayrollCsvProjectLookups,
  type PayrollCsvProjectLookups,
} from "./payroll-timesheet-csv-export";
import type { DbProject } from "./project-resolver";
import {
  normalizeWorkerStateRegion,
  WORKER_STATE_REGION_OPTIONS,
  type WorkerStateRegion,
} from "./worker-state-region";
import {
  getLeaveEndDate,
  getLeaveStartDate,
  isLeaveRequestApproved,
} from "./leave-requests";
import { normalizeLeaveTypeLabel } from "./leave-type-calendar";
import { resolveLeaveTimesheetDaySpec } from "./leave-timesheet-rules";
import { enumerateDateRange, isWeekendIso } from "./scheduler-utils";
import { getProjectDisplayName } from "./project-resolver";
import { isDateInPayWeek } from "./pay-week-utils";
import { resolvePayRuleTemplateNameForWorker } from "./worker-pay-rule-assignment";
import { fetchTags, fetchWorkerTagAssignments } from "./worker-tags";
import { isLeadingHandTagName } from "@/lib/payroll/rules/wa";

export type AccountsTimesheetFilter =
  | "all"
  | "pending"
  | "approved"
  | "exported";

export interface TimesheetLinePayBreakdown extends TimesheetPayLineItem {}

export interface AccountsTimesheetLineBreakdown {
  summary: string;
  items: TimesheetLinePayBreakdown[];
  totalAmount: number;
}

export interface AccountsTimesheetRow extends WorkerTimesheet {
  worker_name: string;
  worker_first_name?: string | null;
  worker_last_name?: string | null;
  worker_trade?: string | null;
  pay_rate_id?: string | null;
  worker_is_hsr?: boolean;
  worker_is_apprentice?: boolean;
  worker_apprentice_year?: number | null;
  worker_has_company_vehicle?: boolean;
  worker_state?: string | null;
  worker_is_leading_hand?: boolean;
  worker_tags?: string[] | null;
  is_leave_preview?: boolean;
  leave_preview_request_status?: LeaveRequestStatus;
  /** From leave_requests.leave_type via leave_request_id — never a timesheets column. */
  leave_request_leave_type?: string | null;
}

const LEAVE_PREVIEW_ID_PREFIX = "leave-preview-";

export function isLeavePreviewTimesheetRow(row: Pick<AccountsTimesheetRow, "id" | "is_leave_preview">): boolean {
  return row.is_leave_preview === true || row.id.startsWith(LEAVE_PREVIEW_ID_PREFIX);
}

function intersectDateRangeWithPayWeek(
  rangeStart: string,
  rangeEnd: string,
  weekStartIso: string,
  weekEndIso: string
): string[] {
  const overlapStart = rangeStart > weekStartIso ? rangeStart : weekStartIso;
  const overlapEnd = rangeEnd < weekEndIso ? rangeEnd : weekEndIso;
  if (overlapEnd < overlapStart) return [];
  return enumerateDateRange(overlapStart, overlapEnd);
}

function buildLeavePreviewTimesheetRow(
  request: LeaveRequest,
  dayIso: string,
  workerMeta: AccountsTimesheetRow | null
): AccountsTimesheetRow {
  const leaveType = normalizeLeaveTypeLabel(request.leave_type);
  const daySpec = resolveLeaveTimesheetDaySpec(leaveType, dayIso, {
    workerState: workerMeta?.worker_state ?? null,
  });
  const projectId = request.project_id?.trim() || null;
  const projectName = projectId ? getProjectDisplayName(projectId) : null;
  const previewSuffix = "Approved leave request (advance preview)";
  const workerName =
    request.worker_name?.trim() ||
    workerMeta?.worker_name ||
    "Unknown worker";

  return {
    id: `${LEAVE_PREVIEW_ID_PREFIX}${request.id}-${dayIso}`,
    worker_id: request.worker_id,
    work_date: dayIso,
    project_id: projectId,
    project_name: projectName,
    start_time: daySpec.startTime,
    finish_time: daySpec.finishTime,
    break_minutes: 0,
    total_hours: daySpec.totalHours,
    work_hours: daySpec.workHours,
    daily_total_hours: daySpec.totalHours,
    activities: daySpec.activities.map((activity) => ({
      id: activity.id,
      startTime: activity.start_time,
      endTime: activity.end_time,
      label: activity.label,
    })),
    breaks: [],
    notes: `${leaveType} - ${previewSuffix}`,
    status: "pending",
    is_draft: false,
    leave_request_id: request.id,
    leave_request_leave_type: leaveType,
    worker_name: workerName,
    worker_first_name: workerMeta?.worker_first_name ?? null,
    worker_last_name: workerMeta?.worker_last_name ?? null,
    worker_trade: workerMeta?.worker_trade ?? null,
    pay_rate_id: workerMeta?.pay_rate_id ?? null,
    worker_is_hsr: workerMeta?.worker_is_hsr ?? false,
    worker_is_apprentice: workerMeta?.worker_is_apprentice ?? false,
    worker_apprentice_year: workerMeta?.worker_apprentice_year ?? null,
    worker_has_company_vehicle: workerMeta?.worker_has_company_vehicle ?? false,
    worker_state: workerMeta?.worker_state ?? null,
    worker_is_leading_hand: workerMeta?.worker_is_leading_hand ?? false,
    worker_tags: workerMeta?.worker_tags ?? null,
    myob_export_status: "not_exported",
    overtime_hours: 0,
    is_checked: false,
    checked_at: null,
    checked_by: null,
    is_leave_preview: true,
    leave_preview_request_status: request.status,
  };
}

/** Add synthetic rows only for approved leave that has no timesheet yet.
 *  Pending worker requests must not appear as timesheets before approval. */
export function mergeAdvanceLeaveRequestsIntoTimesheets(
  rows: AccountsTimesheetRow[],
  leaveRequests: LeaveRequest[],
  weekStartIso: string,
  weekEndIso: string
): AccountsTimesheetRow[] {
  const existingByWorkerDate = new Set(
    rows.map((row) => `${row.worker_id}:${row.work_date}`)
  );
  const workerMetaById = new Map<string, AccountsTimesheetRow>();
  for (const row of rows) {
    if (!workerMetaById.has(row.worker_id)) {
      workerMetaById.set(row.worker_id, row);
    }
  }

  const previewRows: AccountsTimesheetRow[] = [];

  for (const request of leaveRequests) {
    if (!isLeaveRequestApproved(request.status)) continue;

    const leaveStart = getLeaveStartDate(request);
    const leaveEnd = getLeaveEndDate(request);
    const overlappingDays = intersectDateRangeWithPayWeek(
      leaveStart,
      leaveEnd,
      weekStartIso,
      weekEndIso
    );

    for (const dayIso of overlappingDays) {
      if (isWeekendIso(dayIso)) continue;
      if (!isDateInPayWeek(dayIso, weekStartIso, weekEndIso)) continue;
      const key = `${request.worker_id}:${dayIso}`;
      if (existingByWorkerDate.has(key)) continue;

      previewRows.push(
        buildLeavePreviewTimesheetRow(
          request,
          dayIso,
          workerMetaById.get(request.worker_id) ?? null
        )
      );
      existingByWorkerDate.add(key);
    }
  }

  if (previewRows.length === 0) return rows;
  return [...rows, ...previewRows];
}

export { WORKER_STATE_REGION_OPTIONS as ACCOUNTS_TIMESHEET_STATE_OPTIONS };
export type AccountsTimesheetStateFilter = WorkerStateRegion;

/** Parse ACT/NSW/WA/NZ from a project location string (e.g. "Perth, WA"). */
export function parseStateFromProjectLocation(
  location: string | null | undefined
): WorkerStateRegion | null {
  const direct = normalizeWorkerStateRegion(location);
  if (direct) return direct;

  const text = location?.trim();
  if (!text) return null;

  const upper = text.toUpperCase();
  for (const state of WORKER_STATE_REGION_OPTIONS) {
    if (new RegExp(`\\b${state}\\b`).test(upper)) {
      return state;
    }
  }
  if (upper.includes("WESTERN AUSTRALIA")) return "WA";

  return null;
}

/** Worker state first; fall back to the timesheet project's location. */
export function resolveTimesheetStateForFilter(
  row: Pick<AccountsTimesheetRow, "worker_state" | "project_id">,
  projectById: Map<string, DbProject>
): WorkerStateRegion | null {
  const workerState = normalizeWorkerStateRegion(row.worker_state);
  if (workerState) return workerState;

  if (!row.project_id) return null;

  const project = projectById.get(row.project_id);
  return parseStateFromProjectLocation(project?.location ?? null);
}

/**
 * Blank worker state + a WA project (for example "Maddington, WA") must still
 * run the WA pay rule. An already-set ACT/NSW/NZ/WA state is left as stored.
 */
function withResolvedWaWorkerState<
  T extends Pick<AccountsTimesheetRow, "worker_state" | "project_id">,
>(rows: T[], projects: DbProject[]): T[] {
  if (projects.length === 0) return rows;
  const projectById = new Map(projects.map((project) => [project.id, project]));
  return rows.map((row) => {
    if (normalizeWorkerStateRegion(row.worker_state)) return row;
    const resolved = resolveTimesheetStateForFilter(row, projectById);
    if (resolved !== "WA") return row;
    return { ...row, worker_state: "WA" };
  });
}

/** Keep only rows matching the active UI state filter (WA / NSW / ACT). */
export function filterAccountsTimesheetsByState<
  T extends Pick<AccountsTimesheetRow, "worker_state" | "project_id">,
>(
  rows: T[],
  selectedState: AccountsTimesheetStateFilter | null | undefined,
  projects: DbProject[] | Map<string, DbProject> = []
): T[] {
  const normalizedState = normalizeWorkerStateRegion(selectedState);
  if (!normalizedState) return rows;

  const projectById =
    projects instanceof Map
      ? projects
      : new Map(projects.map((project) => [project.id, project]));

  return rows.filter(
    (row) => resolveTimesheetStateForFilter(row, projectById) === normalizedState
  );
}

/** Case-insensitive match on first name, last name, or the displayed full name. */
export function timesheetRowMatchesWorkerQuery(
  row: Pick<AccountsTimesheetRow, "worker_name" | "worker_first_name" | "worker_last_name">,
  query: string
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const first = String(row.worker_first_name ?? "").trim().toLowerCase();
  const last = String(row.worker_last_name ?? "").trim().toLowerCase();
  const full = String(row.worker_name ?? "").trim().toLowerCase();
  const combined = `${first} ${last}`.trim();
  return (
    (first.length > 0 && first.includes(needle)) ||
    (last.length > 0 && last.includes(needle)) ||
    (full.length > 0 && full.includes(needle)) ||
    (combined.length > 0 && combined.includes(needle))
  );
}

export function resolveTimesheetOvertimeHours(row: WorkerTimesheet): number {
  if (row.overtime_hours != null && row.overtime_hours > 0) {
    return Number(row.overtime_hours);
  }
  return Math.max(0, Math.round((Number(row.total_hours) - 8) * 100) / 100);
}

type WorkerPayrollRow = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  trade?: string | null;
  pay_rule_id?: string | null;
  pay_rate_id?: string | null;
  is_hsr?: boolean | null;
  is_apprentice?: boolean | null;
  apprentice_year?: number | null;
  has_company_vehicle?: boolean | null;
  state?: string | null;
};

const WORKER_PAYROLL_SELECT_VARIANTS = [
  "id, first_name, last_name, full_name, pay_rule_id, pay_rate_id, trade, is_hsr, is_apprentice, apprentice_year, has_company_vehicle, state",
  "id, first_name, last_name, full_name, pay_rule_id, pay_rate_id, trade, is_hsr, is_apprentice, has_company_vehicle, state",
  "id, first_name, last_name, full_name, pay_rule_id, pay_rate_id, trade, is_hsr, is_apprentice, state",
  "id, first_name, last_name, full_name, pay_rule_id, pay_rate_id, trade, is_hsr, is_apprentice",
  "id, first_name, last_name, full_name, pay_rule_id, pay_rate_id, trade, is_hsr",
  "id, first_name, last_name, full_name, pay_rule_id, pay_rate_id, trade",
  "id, first_name, last_name, full_name, pay_rule_id, pay_rate_id",
  "id, first_name, last_name, full_name, pay_rate_id",
  "id, first_name, last_name, full_name",
  "id, first_name, last_name",
] as const;

function isMissingWorkerColumnError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("column") &&
    (lower.includes("does not exist") ||
      lower.includes("schema cache") ||
      lower.includes("could not find"))
  );
}

async function fetchWorkerPayrollRows(workerIds: string[]): Promise<WorkerPayrollRow[]> {
  if (workerIds.length === 0) return [];

  try {
    for (const select of WORKER_PAYROLL_SELECT_VARIANTS) {
      const { data, error } = await supabase.from("workers").select(select).in("id", workerIds);
      if (!error) {
        return (data ?? []) as unknown as WorkerPayrollRow[];
      }
      if (handleSupabaseNetworkFetchError(error, "fetch worker payroll rows")) {
        return [];
      }
      if (!isMissingWorkerColumnError(error.message)) {
        console.warn("Failed to resolve worker payroll fields for timesheets:", error.message);
        return [];
      }
    }

    return [];
  } catch (error) {
    if (handleSupabaseNetworkFetchError(error, "fetch worker payroll rows")) {
      return [];
    }
    console.warn("Failed to resolve worker payroll fields for timesheets:", error);
    return [];
  }
}

export function formatTimesheetDatePeriod(workDate: string): string {
  const parsed = new Date(`${workDate}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return workDate;
  return parsed.toLocaleDateString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function myobExportStatusMeta(status: MyobExportStatus | undefined): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case "exported":
      return {
        label: "Exported to MYOB",
        badgeClass: "bg-blue-100 text-blue-800",
      };
    case "processed":
      return {
        label: "Processed",
        badgeClass: "bg-emerald-100 text-emerald-800",
      };
    default:
      return {
        label: "Not Exported",
        badgeClass: "bg-slate-100 text-slate-700",
      };
  }
}

export function approvalStatusMeta(status: TimesheetStatus | string): {
  label: string;
  badgeClass: string;
} {
  switch (normalizeTimesheetStatus(status)) {
    case "approved":
      return {
        label: "Approved",
        badgeClass: "bg-emerald-100 text-emerald-800",
      };
    case "rejected":
      return {
        label: "Rejected",
        badgeClass: "bg-red-100 text-red-800",
      };
    case "draft":
      return {
        label: "Draft",
        badgeClass: "bg-slate-100 text-slate-700",
      };
    default:
      return {
        label: "Pending Review",
        badgeClass: "bg-amber-100 text-amber-800",
      };
  }
}

export function filterAccountsTimesheets(
  rows: AccountsTimesheetRow[],
  filter: AccountsTimesheetFilter
): AccountsTimesheetRow[] {
  switch (filter) {
    case "pending":
      return rows.filter((row) => isTimesheetPending(row.status));
    case "approved":
      return rows.filter((row) => isTimesheetApproved(row.status));
    case "exported":
      return rows.filter(
        (row) =>
          row.myob_export_status === "exported" ||
          row.myob_export_status === "processed"
      );
    default:
      return rows;
  }
}

function extractLeaveTypeFromJoinedTimesheetRow(
  row: Record<string, unknown>
): string | null {
  const nested = row.leave_requests;
  if (Array.isArray(nested) && nested[0] && typeof nested[0] === "object") {
    const leaveType = (nested[0] as Record<string, unknown>).leave_type;
    return leaveType != null ? String(leaveType).trim() || null : null;
  }
  if (nested && typeof nested === "object") {
    const leaveType = (nested as Record<string, unknown>).leave_type;
    return leaveType != null ? String(leaveType).trim() || null : null;
  }
  return null;
}

function mapAccountsTimesheetBaseRow(
  row: Record<string, unknown>
): AccountsTimesheetRow {
  const mapped = mapTimesheetRow(row);
  return {
    ...mapped,
    worker_name: "Unknown worker",
    leave_request_leave_type: extractLeaveTypeFromJoinedTimesheetRow(row),
  };
}

export async function fetchAccountsTimesheets(): Promise<AccountsTimesheetRow[]> {
  if (!isSupabaseConfigured()) return [];

  const orgId = resolveActiveOrganisationId();

  try {
    // Prefer relational leave_type from leave_requests — never select leave_type
    // as a column on worker_timesheets (schema mismatch / silent PostgREST errors).
    const selectWithLeaveJoin =
      "*, leave_requests!leave_request_id(leave_type)";
    let query = supabase.from("worker_timesheets").select(selectWithLeaveJoin);
    query = withOrganisationScope(query, orgId);
    let { data: timesheetData, error: timesheetError } = await query
      .order("work_date", { ascending: false })
      .order("created_at", { ascending: false });

    if (
      timesheetError &&
      (/leave_type|leave_requests|relationship|foreign key/i.test(
        timesheetError.message
      ) ||
        /could not find|schema cache|does not exist/i.test(timesheetError.message))
    ) {
      let fallback = supabase.from("worker_timesheets").select("*");
      fallback = withOrganisationScope(fallback, orgId);
      const retry = await fallback
        .order("work_date", { ascending: false })
        .order("created_at", { ascending: false });
      timesheetData = retry.data;
      timesheetError = retry.error;
    }

    if (timesheetError && isDemoOrganisationScopeBlocked(timesheetError.message, orgId)) {
      return [];
    }

    if (timesheetError && isOrganisationColumnMissing(timesheetError.message)) {
      const retry = await supabase
        .from("worker_timesheets")
        .select("*")
        .order("work_date", { ascending: false })
        .order("created_at", { ascending: false });
      timesheetData = retry.data;
      timesheetError = retry.error;
    }

    if (timesheetError) {
      if (handleSupabaseNetworkFetchError(timesheetError, "fetch accounts timesheets")) {
        return [];
      }
      if (!timesheetError.message.toLowerCase().includes("worker_timesheets")) {
        console.error("Failed to fetch accounts timesheets:", timesheetError.message);
      }
      return [];
    }

    let timesheets = filterRowsByOrganisation(timesheetData ?? [], orgId).map((row) =>
      mapAccountsTimesheetBaseRow(row as Record<string, unknown>)
    );

    // Batch-enrich any leave rows still missing leave_request_leave_type.
    const missingLeaveIds = [
      ...new Set(
        timesheets
          .filter(
            (row) =>
              row.leave_request_id &&
              !String(row.leave_request_leave_type ?? "").trim()
          )
          .map((row) => String(row.leave_request_id))
      ),
    ];
    if (missingLeaveIds.length > 0) {
      const { data: leaveRows, error: leaveError } = await supabase
        .from("leave_requests")
        .select("id, leave_type")
        .in("id", missingLeaveIds);
      if (!leaveError && leaveRows?.length) {
        const leaveTypeById = new Map(
          leaveRows.map((leave) => [
            String((leave as { id?: string }).id ?? ""),
            String((leave as { leave_type?: string | null }).leave_type ?? "").trim() ||
              null,
          ])
        );
        timesheets = timesheets.map((row) => {
          if (!row.leave_request_id || row.leave_request_leave_type) return row;
          return {
            ...row,
            leave_request_leave_type:
              leaveTypeById.get(row.leave_request_id) ?? null,
          };
        });
      }
    }
    if (timesheets.length === 0) return [];

    const workerIds = [...new Set(timesheets.map((row) => row.worker_id))];
    const [workerRows, tagResult, assignmentResult] = await Promise.all([
      fetchWorkerPayrollRows(workerIds),
      fetchTags(),
      fetchWorkerTagAssignments(),
    ]);

    const workerNameById = new Map<string, string>();
    const workerFirstNameById = new Map<string, string | null>();
    const workerLastNameById = new Map<string, string | null>();
    const workerTradeById = new Map<string, string | null>();
    const workerPayRateById = new Map<string, string | null>();
    const workerHsrById = new Map<string, boolean>();
    const workerApprenticeById = new Map<string, boolean>();
    const workerApprenticeYearById = new Map<string, number | null>();
    const workerCompanyVehicleById = new Map<string, boolean>();
    const workerStateById = new Map<string, string | null>();
    const workerTagsById = new Map<string, string[]>();
    const workerLeadingHandById = new Map<string, boolean>();

    const tagNameById = new Map(
      tagResult.tags.map((tag) => [tag.id, tag.name] as const)
    );
    for (const assignment of assignmentResult.assignments) {
      const tagName = tagNameById.get(assignment.tag_id);
      if (!tagName) continue;
      const current = workerTagsById.get(assignment.worker_id) ?? [];
      current.push(tagName);
      workerTagsById.set(assignment.worker_id, current);
      if (isLeadingHandTagName(tagName)) {
        workerLeadingHandById.set(assignment.worker_id, true);
      }
      const tagKey = tagName.trim().toLowerCase().replace(/\s+/g, " ");
      if (tagKey === "hsr" || tagKey === "hsr allowance") {
        workerHsrById.set(assignment.worker_id, true);
      }
    }

    for (const worker of workerRows) {
      const row = worker as WorkerPayrollRow;
      workerNameById.set(row.id, getWorkerDisplayName(row, "Unknown worker"));
      workerFirstNameById.set(row.id, row.first_name?.trim() || null);
      workerLastNameById.set(row.id, row.last_name?.trim() || null);
      workerTradeById.set(row.id, row.trade?.trim() || null);
      workerPayRateById.set(
        row.id,
        row.pay_rule_id?.trim() || row.pay_rate_id?.trim() || null
      );
      workerHsrById.set(
        row.id,
        Boolean(row.is_hsr) || workerHsrById.get(row.id) === true
      );
      workerApprenticeById.set(row.id, Boolean(row.is_apprentice));
      const year = Number(row.apprentice_year);
      workerApprenticeYearById.set(
        row.id,
        year === 1 || year === 2 || year === 3 || year === 4 ? year : null
      );
      workerCompanyVehicleById.set(row.id, Boolean(row.has_company_vehicle));
      workerStateById.set(row.id, row.state?.trim() || null);
      if (isLeadingHandTagName(row.trade)) {
        workerLeadingHandById.set(row.id, true);
      }
    }

    return timesheets.map((row) => ({
      ...row,
      worker_name: workerNameById.get(row.worker_id) ?? row.worker_name ?? "Unknown worker",
      worker_first_name: workerFirstNameById.get(row.worker_id) ?? null,
      worker_last_name: workerLastNameById.get(row.worker_id) ?? null,
      worker_trade: row.worker_trade ?? workerTradeById.get(row.worker_id) ?? null,
      pay_rate_id: workerPayRateById.get(row.worker_id) ?? null,
      worker_is_hsr: workerHsrById.get(row.worker_id) ?? false,
      worker_is_apprentice: workerApprenticeById.get(row.worker_id) ?? false,
      worker_apprentice_year: workerApprenticeYearById.get(row.worker_id) ?? null,
      worker_has_company_vehicle: workerCompanyVehicleById.get(row.worker_id) ?? false,
      worker_state: workerStateById.get(row.worker_id) ?? null,
      worker_is_leading_hand: workerLeadingHandById.get(row.worker_id) ?? false,
      worker_tags: workerTagsById.get(row.worker_id) ?? null,
      leave_request_leave_type: row.leave_request_leave_type ?? null,
      myob_export_status: (row.myob_export_status ?? "not_exported") as MyobExportStatus,
      overtime_hours: resolveTimesheetOvertimeHours(row),
    }));
  } catch (error) {
    if (handleSupabaseNetworkFetchError(error, "fetch accounts timesheets")) {
      return [];
    }
    console.error("Failed to fetch accounts timesheets:", error);
    return [];
  }
}

export async function approveAccountsTimesheets(
  ids: string[],
  approvedBy?: string | null
): Promise<{ error: string | null; updated: number }> {
  if (!isSupabaseConfigured() || ids.length === 0) {
    return { error: null, updated: 0 };
  }

  const now = new Date().toISOString();
  const payload: Record<string, unknown> = {
    status: "approved",
    approved_at: now,
    updated_at: now,
  };
  if (approvedBy?.trim()) {
    payload.approved_by = approvedBy.trim();
  }

  const { data, error } = await supabase
    .from("worker_timesheets")
    .update(payload)
    .in("id", ids)
    .select("id");

  if (error) {
    const fallbackPayload: Record<string, unknown> = { status: "approved" };
    if (approvedBy?.trim()) {
      fallbackPayload.approved_by = approvedBy.trim();
    }

    const fallback = await supabase
      .from("worker_timesheets")
      .update(fallbackPayload)
      .in("id", ids)
      .select("id");

    if (fallback.error) {
      const minimalFallback = await supabase
        .from("worker_timesheets")
        .update({ status: "approved" })
        .in("id", ids)
        .select("id");

      if (minimalFallback.error) {
        return { error: minimalFallback.error.message, updated: 0 };
      }

      return { error: null, updated: minimalFallback.data?.length ?? 0 };
    }

    return { error: null, updated: fallback.data?.length ?? 0 };
  }

  return { error: null, updated: data?.length ?? 0 };
}

export async function checkAccountsTimesheets(
  ids: string[]
): Promise<{ error: string | null; updated: number }> {
  if (!isSupabaseConfigured() || ids.length === 0) {
    return { error: null, updated: 0 };
  }

  const now = new Date().toISOString();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const payload: Record<string, unknown> = {
    is_checked: true,
    checked_at: now,
    updated_at: now,
  };
  if (user?.id) {
    payload.checked_by = user.id;
  }

  const { data, error } = await supabase
    .from("worker_timesheets")
    .update(payload)
    .in("id", ids)
    .select("id");

  if (error) {
    const fallbackPayload: Record<string, unknown> = {
      is_checked: true,
      checked_at: now,
    };
    if (user?.id) {
      fallbackPayload.checked_by = user.id;
    }

    const fallback = await supabase
      .from("worker_timesheets")
      .update(fallbackPayload)
      .in("id", ids)
      .select("id");

    if (fallback.error) {
      const timesheetsFallback = await supabase
        .from("timesheets")
        .update(fallbackPayload)
        .in("id", ids)
        .select("id");

      if (timesheetsFallback.error) {
        return { error: timesheetsFallback.error.message, updated: 0 };
      }

      return { error: null, updated: timesheetsFallback.data?.length ?? 0 };
    }

    return { error: null, updated: fallback.data?.length ?? 0 };
  }

  return { error: null, updated: data?.length ?? 0 };
}

export async function markTimesheetsExportedToMyob(
  ids: string[]
): Promise<{ error: string | null; updated: number }> {
  if (!isSupabaseConfigured() || ids.length === 0) {
    return { error: null, updated: 0 };
  }

  const now = new Date().toISOString();
  const payload = {
    myob_export_status: "exported",
    myob_exported_at: now,
    updated_at: now,
  };

  const { data, error } = await supabase
    .from("worker_timesheets")
    .update(payload)
    .in("id", ids)
    .select("id");

  if (error) {
    if (
      error.message.toLowerCase().includes("myob_export_status") ||
      error.message.toLowerCase().includes("column")
    ) {
      return {
        error:
          "MYOB export columns are missing. Run migration 055_accounts_navigation_and_security.sql in Supabase.",
        updated: 0,
      };
    }
    return { error: error.message, updated: 0 };
  }

  return { error: null, updated: data?.length ?? 0 };
}

export async function markTimesheetsProcessed(
  ids: string[]
): Promise<{ error: string | null; updated: number }> {
  if (!isSupabaseConfigured() || ids.length === 0) {
    return { error: null, updated: 0 };
  }

  const now = new Date().toISOString();
  const payload = {
    myob_export_status: "processed",
    updated_at: now,
  };

  const { data, error } = await supabase
    .from("worker_timesheets")
    .update(payload)
    .in("id", ids)
    .select("id");

  if (error) {
    if (
      error.message.toLowerCase().includes("myob_export_status") ||
      error.message.toLowerCase().includes("column")
    ) {
      return {
        error:
          "MYOB export columns are missing. Run migration 055_accounts_navigation_and_security.sql in Supabase.",
        updated: 0,
      };
    }
    return { error: error.message, updated: 0 };
  }

  return { error: null, updated: data?.length ?? 0 };
}

function escapeCsvValue(value: string | number | null | undefined): string {
  const text = value == null ? "" : String(value);
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildMyobTimesheetCsv(rows: AccountsTimesheetRow[]): string {
  const headers = [
    "Worker Name",
    "Project",
    "Work Date",
    "Start Time",
    "Finish Time",
    "Break Minutes",
    "Total Hours",
    "Overtime Hours",
    "Approval Status",
    "MYOB Export Status",
    "Notes",
  ];

  const lines = rows.map((row) =>
    [
      row.worker_name,
      row.project_name ?? "",
      row.work_date,
      row.start_time,
      row.finish_time,
      row.break_minutes,
      row.total_hours,
      resolveTimesheetOvertimeHours(row),
      row.status,
      row.myob_export_status ?? "not_exported",
      row.notes ?? "",
    ]
      .map(escapeCsvValue)
      .join(",")
  );

  return [headers.join(","), ...lines].join("\n");
}

export function formatPayrollExportUnits(hours: number): number {
  return Math.round(hours * 100) / 100;
}

export function buildPayrollTimesheetExportCsv(
  rows: AccountsTimesheetRow[],
  payRules: PayRateRule[] = [],
  projectsOrLookups: DbProject[] | PayrollCsvProjectLookups = []
): string {
  const exportRows = Array.isArray(projectsOrLookups)
    ? withResolvedWaWorkerState(rows, projectsOrLookups)
    : rows;
  const lookups = resolvePayrollCsvProjectLookups(projectsOrLookups);
  const payRuleLookup = (row: AccountsTimesheetRow) =>
    resolveTimesheetPayRule(row, payRules);
  const exportLines = injectNswWeeklyAllowanceLines(
    exportRows,
    injectActWeeklyLeadingHandLines(
      exportRows,
      collectPayrollExportLines(exportRows, payRuleLookup, lookups),
      payRuleLookup,
      lookups
    ),
    payRuleLookup,
    lookups
  );

  return buildPayrollTimesheetExportCsvFromLines(exportLines);
}

export async function buildPayrollTimesheetExportCsvAsync(
  rows: AccountsTimesheetRow[],
  payRules: PayRateRule[] = []
): Promise<string> {
  const lookups = await fetchPayrollCsvExportProjectLookups();
  return buildPayrollTimesheetExportCsv(rows, payRules, lookups);
}

export { buildPayrollExportFilename } from "./payroll-timesheet-csv-export";

async function enrichTimesheetRowsWithLeaveTypes(
  rows: AccountsTimesheetRow[]
): Promise<AccountsTimesheetRow[]> {
  const missingIds = [
    ...new Set(
      rows
        .filter(
          (row) =>
            row.leave_request_id &&
            !String(row.leave_request_leave_type ?? "").trim()
        )
        .map((row) => String(row.leave_request_id))
    ),
  ];
  if (missingIds.length === 0 || !isSupabaseConfigured()) return rows;

  const { data, error } = await supabase
    .from("leave_requests")
    .select("id, leave_type")
    .in("id", missingIds);

  if (error) {
    throw new Error(
      `Failed to load leave types for export: ${error.message}`
    );
  }

  const leaveTypeById = new Map(
    (data ?? []).map((leave) => [
      String((leave as { id?: string }).id ?? ""),
      String((leave as { leave_type?: string | null }).leave_type ?? "").trim() ||
        null,
    ])
  );

  return rows.map((row) => {
    if (!row.leave_request_id || row.leave_request_leave_type) return row;
    return {
      ...row,
      leave_request_leave_type: leaveTypeById.get(row.leave_request_id) ?? null,
    };
  });
}

function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function downloadPayrollTimesheetCsv(
  rows: AccountsTimesheetRow[],
  payRules: PayRateRule[] = [],
  options: {
    filename?: string;
    projects?: DbProject[];
    lookups?: PayrollCsvProjectLookups;
    /** Active UI state filter (WA / NSW / ACT). Null/undefined = All States. */
    state?: AccountsTimesheetStateFilter | null;
  } = {}
): Promise<{ error: string | null }> {
  try {
    const sourceRows = filterAccountsTimesheetsByState(
      Array.isArray(rows) ? rows.filter(Boolean) : [],
      options.state,
      options.projects ?? []
    );
    if (sourceRows.length === 0) {
      const stateLabel = normalizeWorkerStateRegion(options.state);
      return {
        error: stateLabel
          ? `No timesheets available to export for ${stateLabel}.`
          : "No timesheets available to export.",
      };
    }

    const enrichedRows = withResolvedWaWorkerState(
      await enrichTimesheetRowsWithLeaveTypes(sourceRows),
      options.projects ?? []
    );
    const lookups =
      options.lookups ??
      (options.projects?.length
        ? resolvePayrollCsvProjectLookups(options.projects)
        : await fetchPayrollCsvExportProjectLookups());
    const payRuleLookup = (row: AccountsTimesheetRow) =>
      resolveTimesheetPayRule(row, payRules);
    const exportLines = injectNswWeeklyAllowanceLines(
      enrichedRows,
      injectActWeeklyLeadingHandLines(
        enrichedRows,
        collectPayrollExportLines(enrichedRows, payRuleLookup, lookups),
        payRuleLookup,
        lookups
      ),
      payRuleLookup,
      lookups
    );

    if (exportLines.length === 0) {
      return {
        error:
          "Export produced no payroll lines. Check pay rules and timesheet hours.",
      };
    }

    const csv = buildPayrollTimesheetExportCsvFromLines(exportLines);
    const txt = buildPayrollTimesheetExportMyobTxtFromLines(exportLines);
    const zipName = options.filename ?? buildPayrollExportFilename(enrichedRows);
    const txtName = buildPayrollMyobTxtFilename(enrichedRows);
    const csvName = buildPayrollReviewCsvFilename(enrichedRows);

    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    zip.file(txtName, txt);
    zip.file(csvName, csv);

    const blob = await zip.generateAsync({ type: "blob" });
    const filename = zipName.endsWith(".zip")
      ? zipName
      : `${zipName.replace(/\.csv$/i, "")}.zip`;
    triggerBrowserBlobDownload(blob, filename);
    return { error: null };
  } catch (cause) {
    const message =
      cause instanceof Error
        ? cause.message
        : "Failed to export timesheets.";
    console.error("[downloadPayrollTimesheetCsv]", cause);
    return { error: message };
  }
}

export function downloadMyobTimesheetCsv(
  rows: AccountsTimesheetRow[],
  filename = "sitebolt-myob-timesheets.csv"
): void {
  const csv = buildMyobTimesheetCsv(rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function summarizeTimesheetHours(rows: AccountsTimesheetRow[]): {
  totalHours: string;
  totalOvertime: string;
} {
  const totalHours = rows.reduce((sum, row) => sum + Number(row.total_hours), 0);
  const totalOvertime = rows.reduce(
    (sum, row) => sum + resolveTimesheetOvertimeHours(row),
    0
  );

  return {
    totalHours: formatTimesheetHours(Math.round(totalHours * 100) / 100),
    totalOvertime: formatTimesheetHours(Math.round(totalOvertime * 100) / 100),
  };
}

function findPayRuleById(
  payRules: PayRateRule[],
  id: string | null | undefined
): PayRateRule | null {
  const trimmed = id?.trim();
  if (!trimmed) return null;
  return payRules.find((rule) => rule.id === trimmed) ?? null;
}

function findPayRuleByName(
  payRules: PayRateRule[],
  name: string | null | undefined
): PayRateRule | null {
  const trimmed = name?.trim()?.toLowerCase();
  if (!trimmed) return null;
  return (
    payRules.find(
      (rule) => (rule.rule_name?.trim() || "").toLowerCase() === trimmed
    ) ??
    payRules.find((rule) =>
      (rule.rule_name?.trim() || "").toLowerCase().includes(trimmed)
    ) ??
    null
  );
}

/**
 * Resolve the pay rule for a timesheet the same way payroll export does:
 * explicit worker pay_rule_id / pay_rate_id, then the state-derived Site Worker mapping.
 */
export function resolveTimesheetPayRule(
  row: Pick<AccountsTimesheetRow, "pay_rate_id" | "worker_state">,
  payRules: PayRateRule[]
): PayRateRule | null {
  const rules = Array.isArray(payRules) ? payRules : [];
  const byId = findPayRuleById(rules, row.pay_rate_id);
  if (byId) return byId;

  const templateName = resolvePayRuleTemplateNameForWorker(row.worker_state);
  const byTemplateName = findPayRuleByName(rules, templateName);
  if (byTemplateName) return byTemplateName;

  const state = normalizeWorkerStateRegion(row.worker_state);
  if (state) {
    const byState = rules.find((rule) =>
      (rule.rule_name?.trim() || "").toUpperCase().startsWith(state)
    );
    if (byState) return byState;
  }

  return null;
}

/** True when a timesheet already has a pay rule via stored id, worker state, or name lookup. */
export function timesheetHasResolvablePayRule(
  row: Pick<AccountsTimesheetRow, "pay_rate_id" | "worker_state">,
  payRules: PayRateRule[] = []
): boolean {
  if (row.pay_rate_id?.trim()) return true;
  if (normalizeWorkerStateRegion(row.worker_state)) return true;
  return resolveTimesheetPayRule(row, payRules) != null;
}

/** Admin-only gross pay calculation for Accounts timesheets. */
export function calculateAccountsTimesheetPay(
  row: AccountsTimesheetRow,
  payRules: PayRateRule[]
): import("./calculateTimesheetPay").TimesheetPayBreakdown | null {
  const payRule = resolveTimesheetPayRule(row, payRules);
  if (!payRule) return null;

  return calculateTimesheetPay(row, payRule, {
    hsrApplicable: row.worker_is_hsr ?? false,
    isApprentice: row.worker_is_apprentice ?? false,
    hasCompanyVehicle: row.worker_has_company_vehicle ?? false,
  });
}

/** Itemized hours and pay amounts per daily line entry. */
export function resolveTimesheetLineBreakdown(
  row: AccountsTimesheetRow,
  payRules: PayRateRule[]
): AccountsTimesheetLineBreakdown {
  const payBreakdown = calculateAccountsTimesheetPay(row, payRules);
  const resolvedItems = resolveTimesheetLineItems(row);

  if (!payBreakdown) {
    return {
      summary:
        resolvedItems.length > 0
          ? resolvedItems
              .map((item) => `${item.hours}h ${item.label}`)
              .join(", ")
          : "—",
      items: resolvedItems.map((item) => ({
        category: item.category,
        label: item.label,
        hours: item.hours,
        rate: 0,
        amount: 0,
      })),
      totalAmount: 0,
    };
  }

  return {
    summary: payBreakdown.line_items
      .map((item) => `${item.hours}h ${item.label}`)
      .join(", "),
    items: payBreakdown.line_items,
    totalAmount: payBreakdown.line_items.reduce((sum, item) => sum + item.amount, 0),
  };
}

export function formatTimesheetLineBreakdownAmount(amount: number): string {
  return formatPayCurrency(amount);
}
