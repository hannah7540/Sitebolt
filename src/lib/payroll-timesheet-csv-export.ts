import { supabase, isSupabaseConfigured, type WorkerTimesheet } from "./supabase";
import {
  NSW_SITE_WORKER_PRESET_KEY,
  type PayRateRule,
} from "./pay-rates-and-rules";
import type { DbProject } from "./project-resolver";
import { isSupabaseMissingColumnError } from "./supabase-errors";
import {
  isPublicHolidayEquivalentLeaveType,
  isRdoLeaveType,
  normalizeLeaveTypeLabel,
} from "./leave-type-calendar";
import { resolveLeaveTimesheetDisplay } from "./leave-timesheet-rules";
import {
  calculateTimesheetPay,
  isLeaveTimesheet,
  type TimesheetPayBreakdown,
} from "./calculateTimesheetPay";
import {
  isLeaveLineCategory,
  resolveTimesheetLineItems,
  sumLeaveLineHours,
  sumWorkLineHours,
  type TimesheetLineCategory,
} from "./timesheet-line-items";
import { resolveTimesheetDisplayTotals } from "./timesheet-utils";
import {
  isMealAllowanceEligible,
  MEAL_ALLOWANCE_HOURS_THRESHOLD,
  PAYROLL_MEAL_ALLOWANCE_CATEGORY,
  resolveMealAllowanceThreshold,
  resolveNetWorkedHoursForMealAllowance,
} from "./meal-allowance";
import { resolveTravelPayrollCategory } from "./worker-pay-rule-assignment";
import { splitWorkerFullName } from "./worker-utils";
import { normalizeWorkerStateRegion } from "./worker-state-region";
import {
  calculateWaWorkHours,
  capWaLeaveHours,
  isLeadingHandWorker,
  isWaLeaveWithoutPayLabel,
  isWaTimesheetJurisdiction,
  isWaWeekendOrHoliday,
  mapWaLeaveTypeToPayrollCategory,
  resolveWaLeaveWithoutPayReportHours,
  WA_LEAVE_DAY_HOURS,
  WA_MYOB_CATEGORIES,
  WA_ORDINARY_HOURS,
} from "@/lib/payroll/rules/wa";
import {
  ACT_LEAVE_REPORT_HOURS,
  ACT_MEAL_THRESHOLD_HOURS,
  ACT_MYOB_CATEGORIES,
  buildActWeeklyLeadingHandRows,
  calculateActWorkHours,
  capActLeaveReportHours,
  isActTimesheetJurisdiction,
  isActWeekendOrHoliday,
  mapActLeaveTypeToPayrollCategory,
  resolveActTravelCategory,
} from "@/lib/payroll/rules/act";
import {
  NSW_LEAVE_REPORT_HOURS,
  NSW_MEAL_THRESHOLD_HOURS,
  NSW_MYOB_CATEGORIES,
  buildNswWeeklyAllowanceRows,
  calculateNswWorkHours,
  capNswLeaveReportHours,
  isNswHsrWorker,
  isNswTimesheetJurisdiction,
  isNswWeekendOrHoliday,
  isNswLeadingHandPayrollCategory,
  isNswLeadingHandWorker,
  mapNswLeaveTypeToPayrollCategory,
  resolveNswApprenticeStageCategories,
  resolveNswTravelCategory,
  roundNswAacUnits,
} from "@/lib/payroll/rules/nsw";

/** MYOB AccountRight timesheet import headers (tab-delimited, no leading empty column). */
export const MYOB_TIMESHEET_HEADERS = [
  "Employee Co./Last Name",
  "Employee First Name",
  "Payroll Category",
  "Job",
  "Date",
  "Units",
] as const;

export const PAYROLL_CSV_HEADERS = MYOB_TIMESHEET_HEADERS;

export const PAYROLL_CSV_V2_HEADER = MYOB_TIMESHEET_HEADERS.join(",");

export const MYOB_TIMESHEET_TXT_HEADER = MYOB_TIMESHEET_HEADERS.join("\t");

export type PayrollExportTimesheetRow = WorkerTimesheet & {
  worker_name: string;
  worker_first_name?: string | null;
  worker_last_name?: string | null;
  worker_is_hsr?: boolean;
  worker_is_apprentice?: boolean;
  /** Apprentice year 1–4 when is_apprentice; used for ACT travel S1–S4. */
  worker_apprentice_year?: number | null;
  worker_has_company_vehicle?: boolean;
  worker_state?: string | null;
  worker_is_leading_hand?: boolean;
  worker_tags?: string[] | null;
  worker_trade?: string | null;
  pay_rate_id?: string | null;
  /** From leave_requests via leave_request_id — not a worker_timesheets column. */
  leave_request_leave_type?: string | null;
  /** Legacy or denormalised job number when present on the timesheet row. */
  project_code?: string | null;
  job?: string | null;
  job_number?: string | null;
  project?: string | null;
};

/** Normalised project row for payroll CSV Job / Job Number resolution. */
export type PayrollCsvProjectRecord = {
  id: string;
  name: string;
  code: string;
  projectNumber: string;
};

export type PayrollCsvProjectLookups = {
  byId: Map<string, PayrollCsvProjectRecord>;
  byName: Map<string, PayrollCsvProjectRecord>;
};

const PAYROLL_CSV_PROJECT_SELECT_VARIANTS = [
  "id, project_name, project_code, client",
  "id, project_name, name, code, project_number, client, client_name",
  "id, project_name, slug, project_code",
  "*",
] as const;

const EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS: PayrollCsvProjectLookups = {
  byId: new Map(),
  byName: new Map(),
};

function normalizeProjectLookupKey(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? "";
}

function mapPayrollCsvProjectRow(row: Record<string, unknown>): PayrollCsvProjectRecord | null {
  const id = String(row.id ?? "").trim();
  if (!id) return null;

  const name = String(row.project_name ?? row.name ?? row.slug ?? "").trim();
  const code = String(row.project_code ?? row.code ?? "").trim();
  const projectNumber = String(row.project_number ?? row.project_code ?? row.code ?? "").trim();

  return { id, name, code, projectNumber };
}

function buildPayrollCsvProjectLookupsFromRecords(
  records: PayrollCsvProjectRecord[]
): PayrollCsvProjectLookups {
  const byId = new Map<string, PayrollCsvProjectRecord>();
  const byName = new Map<string, PayrollCsvProjectRecord>();

  for (const project of records) {
    byId.set(project.id, project);

    const nameKey = normalizeProjectLookupKey(project.name);
    if (nameKey && !byName.has(nameKey)) {
      byName.set(nameKey, project);
    }
  }

  return { byId, byName };
}

/** Build lookups from already-loaded DbProject rows (tests / cached UI data). */
export function buildPayrollCsvProjectLookupsFromDbProjects(
  projects: DbProject[] = []
): PayrollCsvProjectLookups {
  const records = projects
    .map((project) =>
      mapPayrollCsvProjectRow({
        id: project.id,
        project_name: project.project_name ?? project.name,
        project_code: project.project_code,
        project_number: project.project_code,
      })
    )
    .filter((record): record is PayrollCsvProjectRecord => record !== null);

  return buildPayrollCsvProjectLookupsFromRecords(records);
}

/** Fetch projects directly from Supabase for payroll CSV export resolution. */
export async function fetchPayrollCsvExportProjectLookups(): Promise<PayrollCsvProjectLookups> {
  if (!isSupabaseConfigured()) return EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS;

  try {
    for (const select of PAYROLL_CSV_PROJECT_SELECT_VARIANTS) {
      const { data, error } = await supabase.from("projects").select(select);

      if (error) {
        if (isSupabaseMissingColumnError(error)) continue;
        return EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS;
      }

      const records = (data ?? [])
        .map((row) =>
          mapPayrollCsvProjectRow(row as unknown as Record<string, unknown>)
        )
        .filter((record): record is PayrollCsvProjectRecord => record !== null);

      return buildPayrollCsvProjectLookupsFromRecords(records);
    }
  } catch {
    return EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS;
  }

  return EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS;
}

export function resolvePayrollCsvProjectLookups(
  projectsOrLookups: DbProject[] | PayrollCsvProjectLookups = []
): PayrollCsvProjectLookups {
  if (!Array.isArray(projectsOrLookups)) {
    return projectsOrLookups;
  }
  return buildPayrollCsvProjectLookupsFromDbProjects(projectsOrLookups);
}

/** Strip client prefix from stored display names (`Client — Project`). */
function extractProjectNameOnly(stored: string | null | undefined): string {
  const trimmed = stored?.trim() ?? "";
  if (!trimmed) return "";
  if (trimmed.includes(" — ")) {
    return trimmed.split(" — ").pop()?.trim() ?? trimmed;
  }
  return trimmed;
}

function resolveStoredProjectNameKeys(row: PayrollExportTimesheetRow): string[] {
  const keys = new Set<string>();
  const candidates = [
    row.project_name,
    row.project,
    row.job,
    extractProjectNameOnly(row.project_name),
  ];

  for (const candidate of candidates) {
    const key = normalizeProjectLookupKey(candidate);
    if (key) keys.add(key);
  }

  return [...keys];
}

function resolveMatchedPayrollCsvProject(
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups
): PayrollCsvProjectRecord | undefined {
  const projectId = row.project_id?.trim();
  if (projectId) {
    const byIdMatch = lookups.byId.get(projectId);
    if (byIdMatch) return byIdMatch;
  }

  for (const nameKey of resolveStoredProjectNameKeys(row)) {
    const byNameMatch = lookups.byName.get(nameKey);
    if (byNameMatch) return byNameMatch;
  }

  return undefined;
}

export interface PayrollCsvExportLine {
  employeeFirstName: string;
  employeeLastName: string;
  payrollCategory: string;
  date: string;
  jobName: string;
  job: string;
  units: number;
}

export interface PayrollCategoryNames {
  baseHourly: string;
  overtime: string;
  siteAllowance: string;
  productivity: string;
  travel: string;
  meal: string;
  hsr: string;
  annualLeavePay: string;
  annualLeaveLoading: string;
}

export const PAYROLL_ANNUAL_LEAVE_PAY_CATEGORY = "Annual Leave Pay";
export const PAYROLL_ANNUAL_LEAVE_LOADING_CATEGORY = "Annual Leave Loading";

/** Live MYOB payroll category labels for NSW Site Worker exports only. */
export const NSW_MYOB_PAYROLL_CATEGORIES = {
  baseHourly: NSW_MYOB_CATEGORIES.baseHourly,
  overtime: NSW_MYOB_CATEGORIES.overtime20,
  siteAllowance: NSW_MYOB_CATEGORIES.siteAllowance,
  productivity: NSW_MYOB_CATEGORIES.aac,
  aac: NSW_MYOB_CATEGORIES.aac,
  travel: NSW_MYOB_CATEGORIES.travel,
  meal: NSW_MYOB_CATEGORIES.meal,
  safety: NSW_MYOB_CATEGORIES.safetyOnSite,
  hsr: NSW_MYOB_CATEGORIES.hsrAllowance,
  publicHoliday: NSW_MYOB_CATEGORIES.publicHoliday,
  rdoTaken: NSW_MYOB_CATEGORIES.rdoTaken,
  personalLeavePay: NSW_MYOB_CATEGORIES.personalLeavePay,
  annualLeavePay: NSW_MYOB_CATEGORIES.annualLeavePay,
  annualLeaveLoading: NSW_MYOB_CATEGORIES.annualLeaveLoading,
} as const;

const NSW_MYOB_CATEGORY_ALIASES: Record<string, string> = {
  "base hours": NSW_MYOB_CATEGORIES.baseHourly,
  "base hourly": NSW_MYOB_CATEGORIES.baseHourly,
  "overtime (2x)": NSW_MYOB_CATEGORIES.overtime20,
  "overtime nsw (2x)": NSW_MYOB_CATEGORIES.overtime20,
  "overtime (1.5x)": NSW_MYOB_CATEGORIES.overtime20,
  "overtime 1.5x": NSW_MYOB_CATEGORIES.overtime20,
  "overtime 2x": NSW_MYOB_CATEGORIES.overtime20,
  "double time": NSW_MYOB_CATEGORIES.overtime20,
  overtime: NSW_MYOB_CATEGORIES.overtime20,
  "aac productivity allowance": NSW_MYOB_CATEGORIES.aac,
  "aac allowance": NSW_MYOB_CATEGORIES.aac,
  aac: NSW_MYOB_CATEGORIES.aac,
  "productivity allowance": NSW_MYOB_CATEGORIES.aac,
  productivity: NSW_MYOB_CATEGORIES.aac,
  "all-purpose": NSW_MYOB_CATEGORIES.aac,
  "all purpose": NSW_MYOB_CATEGORIES.aac,
  "all purpose allowance": NSW_MYOB_CATEGORIES.aac,
  "site allowance": NSW_MYOB_CATEGORIES.siteAllowance,
  "site allowance 2026": NSW_MYOB_CATEGORIES.siteAllowance,
  "travel allowance": NSW_MYOB_CATEGORIES.travel,
  "travel allowance nsw": NSW_MYOB_CATEGORIES.travel,
  "travel nsw": NSW_MYOB_CATEGORIES.travel,
  "travel nsw apprentice": NSW_MYOB_CATEGORIES.travelStage1,
  "meal allowance": NSW_MYOB_CATEGORIES.meal,
  "meal allowance nsw": NSW_MYOB_CATEGORIES.meal,
  "meal allowance nsw 2025": NSW_MYOB_CATEGORIES.meal,
  "hsr allowance": NSW_MYOB_CATEGORIES.hsrAllowance,
  hsr: NSW_MYOB_CATEGORIES.hsrAllowance,
  safety: NSW_MYOB_CATEGORIES.safetyOnSite,
  "safety on site": NSW_MYOB_CATEGORIES.safetyOnSite,
  "public holiday pay": NSW_MYOB_CATEGORIES.publicHoliday,
  "public holiday": NSW_MYOB_CATEGORIES.publicHoliday,
};

/** Safe string coerce + trim for export fields that may be null/undefined. */
function safeTrim(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function normalizePayrollCategoryKey(category: string | null | undefined): string {
  return safeTrim(category).toLowerCase().replace(/\s+/g, " ");
}

export function isNswPayrollExportContext(
  payRule: PayRateRule | null | undefined,
  workerState?: string | null
): boolean {
  if (
    isNswTimesheetJurisdiction({
      workerState,
      payRuleName: payRule?.rule_name,
    })
  ) {
    return true;
  }
  return payRule?.preset_key === NSW_SITE_WORKER_PRESET_KEY;
}

export function isWaPayrollExportContext(
  payRule: PayRateRule | null | undefined,
  workerState?: string | null
): boolean {
  return isWaTimesheetJurisdiction({
    workerState,
    payRuleName: payRule?.rule_name,
  });
}

export function isActPayrollExportContext(
  payRule: PayRateRule | null | undefined,
  workerState?: string | null
): boolean {
  return isActTimesheetJurisdiction({
    workerState,
    payRuleName: payRule?.rule_name,
  });
}

/** NSW-only MYOB label translation. Other states keep their existing export strings. */
export function mapNswMyobPayrollCategory(
  category: string | null | undefined
): string {
  const trimmed = safeTrim(category);
  if (!trimmed) return "";
  return NSW_MYOB_CATEGORY_ALIASES[normalizePayrollCategoryKey(trimmed)] ?? trimmed;
}

function finalizeExportPayrollCategory(
  category: string | null | undefined,
  isNsw: boolean
): string {
  const trimmed = safeTrim(category);
  return isNsw ? mapNswMyobPayrollCategory(trimmed) : trimmed;
}

const LEAVE_LINE_TO_PAYROLL_CATEGORY: Record<TimesheetLineCategory, string> = {
  work: "Base Hourly",
  sick_leave: "Personal Leave Pay",
  personal_leave: "Personal Leave Pay",
  annual_leave: PAYROLL_ANNUAL_LEAVE_PAY_CATEGORY,
  carers_leave: "Personal Leave Pay",
  leave_without_pay: "Leave Without Pay",
  wfh: "Base Hourly",
  rdo: "RDO Taken",
  public_holiday: "Public Holiday Pay",
};

export function isAnnualLeavePayrollCategory(
  category: string | null | undefined
): boolean {
  return safeTrim(category) === PAYROLL_ANNUAL_LEAVE_PAY_CATEGORY;
}

function roundUnits(value: number): number {
  return Math.round(value * 10) / 10;
}

function roundAacUnits(value: number): number {
  return Math.round(value * 100) / 100;
}

function isAacPayrollCategory(category: string | null | undefined): boolean {
  return safeTrim(category) === NSW_MYOB_CATEGORIES.aac;
}

export function formatPayrollExportDate(
  isoDate: string | null | undefined
): string {
  const raw = safeTrim(isoDate);
  if (!raw) return "";
  const [year, month, day] = raw.split("-").map(Number);
  if (!year || !month || !day) return raw;
  return `${day}/${String(month).padStart(2, "0")}/${year}`;
}

export function formatPayrollExportUnitsValue(
  units: number,
  payrollCategory?: string
): string {
  if (!Number.isFinite(units)) return payrollCategory && isAacPayrollCategory(payrollCategory)
    ? "0.00"
    : "0.0";
  if (payrollCategory && isAacPayrollCategory(payrollCategory)) {
    return roundAacUnits(units).toFixed(2);
  }
  return roundUnits(units).toFixed(1);
}

function payrollExportDateStamp(rows: PayrollExportTimesheetRow[]): string {
  if (rows.length === 0) return "export";
  const dates = [...new Set(rows.map((row) => row.work_date))].sort();
  const start = dates[0]!;
  const end = dates[dates.length - 1]!;
  return start === end ? start : `${start}_to_${end}`;
}

export function buildPayrollExportFilename(
  rows: PayrollExportTimesheetRow[],
  state?: string | null
): string {
  const statePart = normalizeWorkerStateRegion(state);
  const prefix = statePart
    ? `timesheets_export_${statePart}_`
    : "timesheets_export_";
  return `${prefix}${payrollExportDateStamp(rows)}.zip`;
}

export function buildPayrollMyobTxtFilename(rows: PayrollExportTimesheetRow[]): string {
  return `timesheets_myob_${payrollExportDateStamp(rows)}.txt`;
}

export function buildPayrollReviewCsvFilename(rows: PayrollExportTimesheetRow[]): string {
  return `timesheets_${payrollExportDateStamp(rows)}.csv`;
}

export function resolvePayrollCategoryNames(
  payRule: PayRateRule | null,
  options?: { isApprentice?: boolean; workerState?: string | null }
): PayrollCategoryNames {
  const isApprentice =
    options?.isApprentice ??
    payRule?.rule_name?.toLowerCase().includes("apprentice") ??
    false;
  const isNsw = isNswPayrollExportContext(payRule, options?.workerState);
  const isWa = isWaPayrollExportContext(payRule, options?.workerState);
  const isAct = isActPayrollExportContext(payRule, options?.workerState);

  if (isWa) {
    return {
      baseHourly: WA_MYOB_CATEGORIES.baseHourly,
      overtime: WA_MYOB_CATEGORIES.overtime,
      siteAllowance: "Site Allowance WA",
      productivity: "Productivity Allowance WA",
      travel: "Travel WA",
      meal: "Meal Allowance WA",
      hsr: "HSR allowance",
      annualLeavePay: WA_MYOB_CATEGORIES.annualLeavePay,
      annualLeaveLoading: WA_MYOB_CATEGORIES.annualLeaveLoading,
    };
  }

  if (isAct) {
    return {
      baseHourly: ACT_MYOB_CATEGORIES.baseHourly,
      overtime: ACT_MYOB_CATEGORIES.overtime20,
      siteAllowance: ACT_MYOB_CATEGORIES.productivity,
      productivity: ACT_MYOB_CATEGORIES.productivity,
      travel: ACT_MYOB_CATEGORIES.travel,
      meal: ACT_MYOB_CATEGORIES.mealAllowance,
      hsr: "HSR allowance",
      annualLeavePay: ACT_MYOB_CATEGORIES.annualLeavePay,
      annualLeaveLoading: ACT_MYOB_CATEGORIES.annualLeaveLoading,
    };
  }

  if (isNsw) {
    return {
      baseHourly: NSW_MYOB_CATEGORIES.baseHourly,
      overtime: NSW_MYOB_CATEGORIES.overtime20,
      siteAllowance: NSW_MYOB_CATEGORIES.siteAllowance,
      productivity: NSW_MYOB_CATEGORIES.aac,
      travel: NSW_MYOB_CATEGORIES.travel,
      meal: NSW_MYOB_CATEGORIES.meal,
      hsr: NSW_MYOB_CATEGORIES.hsrAllowance,
      annualLeavePay: NSW_MYOB_CATEGORIES.annualLeavePay,
      annualLeaveLoading: NSW_MYOB_CATEGORIES.annualLeaveLoading,
    };
  }

  return {
    baseHourly: "Base Hourly",
    overtime: "Overtime NSW (2x)",
    siteAllowance: "Site Allowance 2026",
    productivity: "AAC Productivity Allowance",
    travel: resolveTravelPayrollCategory(isApprentice, options?.workerState),
    meal: PAYROLL_MEAL_ALLOWANCE_CATEGORY,
    hsr: "HSR allowance",
    annualLeavePay: PAYROLL_ANNUAL_LEAVE_PAY_CATEGORY,
    annualLeaveLoading: PAYROLL_ANNUAL_LEAVE_LOADING_CATEGORY,
  };
}

export function mapLeaveTypeToPayrollCategory(
  leaveType?: string | null
): string {
  const raw = safeTrim(leaveType).toLowerCase();
  // Honour exact DB short values before label normalisation.
  if (raw === "sick" || raw.includes("sick")) {
    return "Personal Leave Pay";
  }

  const normalized = normalizeLeaveTypeLabel(safeTrim(leaveType));

  // Picnic Day exports as Public Holiday Pay for all workers.
  if (isPublicHolidayEquivalentLeaveType(normalized)) {
    return "Public Holiday Pay";
  }

  switch (normalized) {
    case "Personal Leave":
    case "Sick Leave":
    case "Sick":
    case "Carers Leave":
      return "Personal Leave Pay";
    case "Annual Leave":
    case "Leave":
      return PAYROLL_ANNUAL_LEAVE_PAY_CATEGORY;
    case "RDO":
    case "Flexi RDO":
      return "RDO Taken";
    case "Leave without pay":
      return "Leave Without Pay";
    default:
      // Do not treat unknown leave as Annual (avoids false Annual Leave Loading).
      if (raw.includes("personal") || raw.includes("carer")) {
        return "Personal Leave Pay";
      }
      if (raw.includes("annual")) {
        return PAYROLL_ANNUAL_LEAVE_PAY_CATEGORY;
      }
      if (raw.includes("picnic")) {
        return "Public Holiday Pay";
      }
      return "Personal Leave Pay";
  }
}

function resolveEmployeeNames(row: PayrollExportTimesheetRow): {
  firstName: string;
  lastName: string;
} {
  const firstName = safeTrim(row.worker_first_name);
  const lastName = safeTrim(row.worker_last_name);
  if (firstName || lastName) {
    return {
      firstName,
      lastName,
    };
  }
  return splitWorkerFullName(safeTrim(row.worker_name));
}

/**
 * Resolve payroll CSV Job (project name) and Job Number (project code).
 * JOB NAME column ← project name only; JOB column ← project code / number.
 */
function resolveJobFields(
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups = EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS
): { jobName: string; job: string } {
  const matchedProj = resolveMatchedPayrollCsvProject(row, lookups);

  const jobName =
    safeTrim(matchedProj?.name) ||
    extractProjectNameOnly(row.project_name) ||
    safeTrim(row.project) ||
    safeTrim(row.job) ||
    "";

  const jobNumber =
    safeTrim(matchedProj?.code) ||
    safeTrim(matchedProj?.projectNumber) ||
    safeTrim(row.project_code) ||
    safeTrim(row.job_number) ||
    "";

  return {
    jobName: jobName.toUpperCase(),
    job: jobNumber,
  };
}

/**
 * Hours fed to the WA splitter. The pay calculator can report only the 7.6
 * ordinary cap while daily_total_hours / total_hours still hold the full day.
 * Use the largest real worked total so overtime and allowances are not dropped.
 */
function resolveWaExportShiftHours(
  row: PayrollExportTimesheetRow,
  calculatedHours: number
): number {
  const display = resolveTimesheetDisplayTotals(row);
  const calculated = Number.isFinite(calculatedHours) ? Math.max(0, calculatedHours) : 0;
  const stored = [
    display.workHours,
    Number(row.daily_total_hours),
    Number(row.total_hours),
    Number(row.work_hours),
  ].filter((value) => Number.isFinite(value) && value > 0 && value < 24);
  const storedMax = stored.length > 0 ? Math.max(...stored) : 0;
  // Keep a real overtime day as calculated. Only replace the 7.6 ordinary cap
  // when the timesheet still has a larger worked total.
  if (calculated > WA_ORDINARY_HOURS) return roundUnits(calculated);
  if (storedMax > calculated) return roundUnits(storedMax);
  return roundUnits(calculated);
}

/** Net paid work hours used as allowance units (e.g. 8.0, 10.0, 11.0). */
function resolveWorkedShiftHours(
  row: PayrollExportTimesheetRow,
  breakdown: TimesheetPayBreakdown | null
): number {
  if (breakdown) {
    return Math.max(0, roundUnits(breakdown.work_hours));
  }

  const totals = resolveTimesheetDisplayTotals(row);
  // workHours is already net of break.
  return Math.max(0, roundUnits(totals.workHours));
}

function pushWaWorkExportLines(
  lines: PayrollCsvExportLine[],
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  shiftHours: number
): void {
  const weekendOrHoliday = isWaWeekendOrHoliday(row.work_date);
  const split = calculateWaWorkHours(shiftHours, weekendOrHoliday);

  // One Base Hourly row for the whole ordinary day. Pre-break and post-break
  // segments are already included in shiftHours, so they are not exported
  // as separate lines. RDO Accrual (0.4 between 7.6 and 8.0) is not exported.
  // Leading Hand is one unit per qualifying day, not per segment.
  if (split.baseHourly > 0) {
    pushLine(lines, row, lookups, WA_MYOB_CATEGORIES.baseHourly, split.baseHourly);
  }

  if (split.overtime15 > 0) {
    pushLine(lines, row, lookups, WA_MYOB_CATEGORIES.overtime, split.overtime15);
  }
  if (isLeadingHandWorker(row) && shiftHours > 0) {
    pushLine(lines, row, lookups, WA_MYOB_CATEGORIES.leadingHand, 1);
  }
}

function pushActWorkExportLines(
  lines: PayrollCsvExportLine[],
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  shiftHours: number
): void {
  const leaveType = resolveTimesheetLeaveTypeForExport(row);
  const isLeaveDay = Boolean(leaveType);
  const isRdoDay = isRdoLeaveType(leaveType);
  const weekendOrHoliday = isActWeekendOrHoliday(row.work_date);
  const split = calculateActWorkHours(shiftHours, weekendOrHoliday);

  // Base Hourly capped at 7.6 on the report (0.4 RDO accrual concept is not exported).
  if (split.baseReport > 0) {
    pushLine(lines, row, lookups, ACT_MYOB_CATEGORIES.baseHourly, split.baseReport);
  }
  if (split.overtime15 > 0) {
    pushLine(lines, row, lookups, ACT_MYOB_CATEGORIES.overtime15, split.overtime15);
  }
  if (split.overtime20 > 0) {
    pushLine(lines, row, lookups, ACT_MYOB_CATEGORIES.overtime20, split.overtime20);
  }

  // Productivity + meal: worked days only — excluded on any leave.
  if (!isLeaveDay && split.productivity > 0) {
    pushLine(lines, row, lookups, ACT_MYOB_CATEGORIES.productivity, split.productivity);
  }

  const travelCategory = resolveActTravelCategory({
    isApprentice: row.worker_is_apprentice ?? false,
    apprenticeYear: row.worker_apprentice_year,
    hasCompanyVehicle: row.worker_has_company_vehicle ?? false,
    isLeaveDay,
    isRdoDay,
    workerTrade: row.worker_trade,
  });
  if (travelCategory) {
    pushLine(lines, row, lookups, travelCategory, 1);
  }

  if (
    !isLeaveDay &&
    isMealAllowanceEligible(
      resolveNetWorkedHoursForMealAllowance(row),
      ACT_MEAL_THRESHOLD_HOURS
    )
  ) {
    pushLine(lines, row, lookups, ACT_MYOB_CATEGORIES.mealAllowance, 1);
  }
}

function pushNswWorkExportLines(
  lines: PayrollCsvExportLine[],
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  shiftHours: number
): void {
  const leaveType = resolveTimesheetLeaveTypeForExport(row);
  const isLeaveDay = Boolean(leaveType);
  const isRdoDay = isRdoLeaveType(leaveType);
  const weekendOrHoliday = isNswWeekendOrHoliday(row.work_date);
  const split = calculateNswWorkHours(shiftHours, weekendOrHoliday);

  // Base Hourly capped at 7.2 on the report (0.8 RDO accrual concept is not exported).
  if (split.baseReport > 0) {
    pushLine(lines, row, lookups, NSW_MYOB_CATEGORIES.baseHourly, split.baseReport, true);
  }
  if (split.overtime20 > 0) {
    pushLine(lines, row, lookups, NSW_MYOB_CATEGORIES.overtime20, split.overtime20, true);
  }

  if (shiftHours > 0) {
    // Site / AAC / meal / HSR / site stages: worked days only — excluded on any leave.
    if (!isLeaveDay) {
      pushLine(
        lines,
        row,
        lookups,
        NSW_MYOB_CATEGORIES.siteAllowance,
        roundNswAacUnits(shiftHours),
        true
      );
      pushLine(
        lines,
        row,
        lookups,
        NSW_MYOB_CATEGORIES.aac,
        roundNswAacUnits(shiftHours),
        true
      );

      if (
        isMealAllowanceEligible(
          resolveNetWorkedHoursForMealAllowance(row),
          NSW_MEAL_THRESHOLD_HOURS
        )
      ) {
        pushLine(lines, row, lookups, NSW_MYOB_CATEGORIES.meal, 1, true);
      }

      if (isNswHsrWorker(row)) {
        pushLine(
          lines,
          row,
          lookups,
          NSW_MYOB_CATEGORIES.hsrAllowance,
          roundNswAacUnits(shiftHours),
          true
        );
      }
    }

    // Travel NSW / Travel Stage: worked days + RDO; excluded on other leave.
    const travelCategory = resolveNswTravelCategory({
      isApprentice: row.worker_is_apprentice ?? false,
      hasCompanyVehicle: row.worker_has_company_vehicle ?? false,
      isLeaveDay,
      isRdoDay,
    });
    if (travelCategory) {
      pushLine(lines, row, lookups, travelCategory, 1, true);
    }

    const apprenticeStages = resolveNswApprenticeStageCategories({
      isApprentice: row.worker_is_apprentice ?? false,
      apprenticeYear: row.worker_apprentice_year,
      hasCompanyVehicle: row.worker_has_company_vehicle ?? false,
      isLeaveDay,
      isRdoDay,
      workerTrade: row.worker_trade,
    });
    if (apprenticeStages?.travel) {
      pushLine(lines, row, lookups, apprenticeStages.travel, 1, true);
    }
    if (apprenticeStages?.site) {
      pushLine(lines, row, lookups, apprenticeStages.site, 1, true);
    }
  }
}

/**
 * NSW/ACT travel on RDO days (leave export path has no work-allowance lines).
 * Non-RDO leave never receives travel.
 */
function pushRdoTravelAllowanceLines(
  lines: PayrollCsvExportLine[],
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  options: { isAct?: boolean; isNsw?: boolean }
): void {
  const leaveType = resolveTimesheetLeaveTypeForExport(row);
  if (!isRdoLeaveType(leaveType)) return;

  if (options.isAct) {
    const travelCategory = resolveActTravelCategory({
      isApprentice: row.worker_is_apprentice ?? false,
      apprenticeYear: row.worker_apprentice_year,
      hasCompanyVehicle: row.worker_has_company_vehicle ?? false,
      isLeaveDay: true,
      isRdoDay: true,
      workerTrade: row.worker_trade,
    });
    if (travelCategory) {
      pushLine(lines, row, lookups, travelCategory, 1);
    }
    return;
  }

  if (options.isNsw) {
    const travelCategory = resolveNswTravelCategory({
      isApprentice: row.worker_is_apprentice ?? false,
      hasCompanyVehicle: row.worker_has_company_vehicle ?? false,
      isLeaveDay: true,
      isRdoDay: true,
    });
    if (travelCategory) {
      pushLine(lines, row, lookups, travelCategory, 1, true);
    }

    const apprenticeStages = resolveNswApprenticeStageCategories({
      isApprentice: row.worker_is_apprentice ?? false,
      apprenticeYear: row.worker_apprentice_year,
      hasCompanyVehicle: row.worker_has_company_vehicle ?? false,
      isLeaveDay: true,
      isRdoDay: true,
      workerTrade: row.worker_trade,
    });
    // Travel stages eligible on RDO; site stages remain work-only (null here).
    if (apprenticeStages?.travel) {
      pushLine(lines, row, lookups, apprenticeStages.travel, 1, true);
    }
  }
}

/** AAC is paid on every hour worked (base + overtime). */
function resolveAacExportHours(
  row: PayrollExportTimesheetRow,
  breakdown: TimesheetPayBreakdown | null
): number {
  if (breakdown) {
    const allWorkedHours = breakdown.base_hours + breakdown.overtime_hours;
    return Math.max(0, roundAacUnits(allWorkedHours > 0 ? allWorkedHours : breakdown.work_hours));
  }
  return Math.max(0, roundAacUnits(resolveWorkedShiftHours(row, null)));
}

function hasWorkedPayLines(breakdown: TimesheetPayBreakdown | null): boolean {
  if (!breakdown) return false;
  return breakdown.base_hours > 0 || breakdown.overtime_hours > 0;
}

/**
 * Leave rows must not also be paid as Base Hourly.
 *
 * A leave timesheet is one row (leave_request_id, leave notes, or leave-only
 * activities). Its hours are exported only as the leave category. That includes
 * rows whose activity was stored as work — those still resolve a leave type
 * and were emitting Base Hourly plus Personal Leave Pay for the same hours.
 *
 * A single timesheet that contains both a work activity and a leave activity
 * keeps the work lines, so the worked portion is not dropped.
 */
function shouldSuppressWorkExportForLeaveRow(
  row: PayrollExportTimesheetRow
): boolean {
  if (!isLeaveTimesheet(row)) return false;
  const activities = row.activities ?? [];
  const workHours = sumWorkLineHours(activities);
  const leaveHours = sumLeaveLineHours(activities);
  if (workHours > 0 && leaveHours > 0) return false;
  return true;
}

/**
 * Explicitly inject mandatory daily allowance rows after base/overtime lines.
 * Only called when the worker worked that day (base or overtime > 0).
 */
function injectDailyAllowanceRows(
  lines: PayrollCsvExportLine[],
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  shiftHours: number,
  categories: Pick<PayrollCategoryNames, "travel" | "meal" | "siteAllowance" | "productivity">,
  mealThreshold: number,
  isNsw: boolean,
  options?: { includeAac?: boolean; aacHours?: number }
): void {
  if (shiftHours <= 0) return;

  if (!row.worker_has_company_vehicle) {
    pushLine(lines, row, lookups, categories.travel, 1, isNsw);
  }
  pushLine(lines, row, lookups, categories.siteAllowance, shiftHours, isNsw);

  const aacHours = options?.aacHours ?? shiftHours;
  if (isNsw && options?.includeAac !== false && aacHours > 0) {
    pushLine(lines, row, lookups, NSW_MYOB_CATEGORIES.aac, aacHours, true);
  } else if (
    !isNsw &&
    finalizeExportPayrollCategory(categories.productivity, isNsw) !==
      finalizeExportPayrollCategory(categories.siteAllowance, isNsw)
  ) {
    pushLine(lines, row, lookups, categories.productivity, shiftHours, isNsw);
  }

  if (isMealAllowanceEligible(
    resolveNetWorkedHoursForMealAllowance(row),
    mealThreshold
  )) {
    pushLine(lines, row, lookups, categories.meal, 1, isNsw);
  }
}

const PAYROLL_CATEGORY_SORT_ORDER: Record<string, number> = {
  "Base Hourly": 10,
  "RDO Accrual": 15,
  "Overtime 1.5": 20,
  "Overtime (1.5x)": 20,
  "Overtime (2x)": 21,
  "Overtime NSW (2x)": 21,
  Travel: 30,
  "Travel NSW": 30,
  "Travel NSW Apprentice": 30,
  "Travel Allow Apprentice - S1": 31,
  "Travel Allow Apprentice - S2": 32,
  "Travel Allow Apprentice - S3": 33,
  "Travel Allow Apprentice - S4": 34,
  "Travel Allowance Stage 1": 35,
  "Travel Allowance Stage 2": 36,
  "Travel Allowance Stage 3": 37,
  "Travel Allowance Stage 4": 38,
  "meal allowance": 40,
  "Meal Allowance NSW 2025": 40,
  "Site Allowance 2026": 50,
  "Site Allowance Stage 1": 51,
  "Site Allowance Stage 2": 52,
  "Site Allowance Stage 3": 53,
  "Site Allowance Stage 4": 54,
  Productivity: 55,
  AAC: 55,
  "AAC Productivity Allowance": 60,
  "Leading Hand Allowance": 65,
  "Leading Hand 1-10": 65,
  "Leading Hand 10+": 66,
  "Leading Hand 6-10": 65,
  "Safety on site": 70,
  "HSR Allowance": 71,
  "HSR allowance": 71,
  "Personal Leave Pay": 110,
  "Annual Leave Pay": 120,
  "Annual Leave Loading": 130,
  "RDO Taken": 140,
  "Public Holiday": 150,
  "Public Holiday Pay": 150,
  "Leave without pay": 160,
  "Leave Without Pay": 160,
};

function payrollCategorySortIndex(category: string): number {
  return PAYROLL_CATEGORY_SORT_ORDER[category] ?? 999;
}

function parsePayrollExportDateSortKey(date?: string | null): number {
  const raw = safeTrim(date);
  if (!raw) return 0;
  const [day, month, year] = raw.split("/").map(Number);
  if (!day || !month || !year) return 0;
  return new Date(year, month - 1, day).getTime();
}

/**
 * Group and order export rows:
 * 1) date chronological (parsed DD/MM/YYYY → real date value)
 * 2) worker last/first name (keeps one worker's lines together on that date)
 * 3) pay category sequence
 */
export function sortPayrollExportLines(
  lines: PayrollCsvExportLine[]
): PayrollCsvExportLine[] {
  return omitNswLeadingHandExportLines([...(Array.isArray(lines) ? lines : [])]).sort((a, b) => {
    const dateCompare =
      parsePayrollExportDateSortKey(safeTrim(a?.date)) -
      parsePayrollExportDateSortKey(safeTrim(b?.date));
    if (dateCompare !== 0) return dateCompare;

    const lastNameCompare = safeTrim(a?.employeeLastName).localeCompare(
      safeTrim(b?.employeeLastName)
    );
    if (lastNameCompare !== 0) return lastNameCompare;

    const firstNameCompare = safeTrim(a?.employeeFirstName).localeCompare(
      safeTrim(b?.employeeFirstName)
    );
    if (firstNameCompare !== 0) return firstNameCompare;

    return (
      payrollCategorySortIndex(safeTrim(a?.payrollCategory)) -
      payrollCategorySortIndex(safeTrim(b?.payrollCategory))
    );
  });
}

function roundExportUnits2(value: number): number {
  return Math.round(value * 100) / 100;
}

function waDailyExportKey(line: PayrollCsvExportLine): string {
  return [
    safeTrim(line.employeeLastName).toLowerCase(),
    safeTrim(line.employeeFirstName).toLowerCase(),
    safeTrim(line.date),
    safeTrim(line.job).toLowerCase(),
    safeTrim(line.jobName).toLowerCase(),
  ].join("|");
}

function payrollExportDateToIso(date: string): string {
  const [day, month, year] = safeTrim(date).split("/").map(Number);
  if (!day || !month || !year) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Collapse WA lines that share an employee, date, job, and payroll category.
 * Worked segments (pre-break / post-break, or separate rows) become one units
 * total. When those Base Hourly pieces exceed 7.6 and overtime was not already
 * calculated, the daily total is split once: Base Hourly 7.6, then Overtime 1.5
 * after 8.0. Leading Hand stays 1 per day.
 */
export function consolidateWaDailyCategoryLines(
  lines: PayrollCsvExportLine[]
): PayrollCsvExportLine[] {
  const groups = new Map<string, PayrollCsvExportLine[]>();
  const order: string[] = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    const key = waDailyExportKey(line);
    const existing = groups.get(key);
    if (existing) {
      existing.push(line);
    } else {
      groups.set(key, [line]);
      order.push(key);
    }
  }

  const consolidated: PayrollCsvExportLine[] = [];
  for (const key of order) {
    consolidated.push(...consolidateOneWaDay(groups.get(key) ?? []));
  }
  return consolidated;
}

function consolidateOneWaDay(
  dayLines: PayrollCsvExportLine[]
): PayrollCsvExportLine[] {
  const byCategory = new Map<
    string,
    { template: PayrollCsvExportLine; units: number }
  >();

  for (const line of dayLines) {
    const category = safeTrim(line.payrollCategory);
    if (!category) continue;
    const current = byCategory.get(category);
    const units = Number(line.units);
    const safeUnits = Number.isFinite(units) ? units : 0;
    if (current) {
      current.units += safeUnits;
    } else {
      byCategory.set(category, { template: line, units: safeUnits });
    }
  }

  const base = byCategory.get(WA_MYOB_CATEGORIES.baseHourly);
  const overtime = byCategory.get(WA_MYOB_CATEGORIES.overtime);
  const baseUnits = roundExportUnits2(base?.units ?? 0);
  const overtimeUnits = roundExportUnits2(overtime?.units ?? 0);

  // Separate short segments each export as Base Hourly. Sum them, then apply
  // the daily cap once. A day that already has Overtime 1.5 keeps that line —
  // its base pieces are already the 7.6 ordinary bucket.
  if (base && baseUnits > WA_ORDINARY_HOURS && overtimeUnits <= 0) {
    const iso = payrollExportDateToIso(base.template.date);
    const split = calculateWaWorkHours(
      baseUnits,
      iso ? isWaWeekendOrHoliday(iso) : false
    );
    if (split.baseHourly > 0) {
      byCategory.set(WA_MYOB_CATEGORIES.baseHourly, {
        template: base.template,
        units: split.baseHourly,
      });
    } else {
      byCategory.delete(WA_MYOB_CATEGORIES.baseHourly);
    }
    if (split.overtime15 > 0) {
      byCategory.set(WA_MYOB_CATEGORIES.overtime, {
        template: { ...base.template, payrollCategory: WA_MYOB_CATEGORIES.overtime },
        units: split.overtime15,
      });
    }
  }

  const merged: PayrollCsvExportLine[] = [];
  for (const [category, entry] of byCategory) {
    const units =
      category === WA_MYOB_CATEGORIES.leadingHand
        ? entry.units > 0
          ? 1
          : 0
        : roundExportUnits2(entry.units);
    if (units <= 0 && !isWaLeaveWithoutPayLabel(category)) continue;
    merged.push({
      ...entry.template,
      payrollCategory: category,
      units,
    });
  }
  return merged;
}

/** Build export lines, merging WA daily category duplicates only. */
export function collectPayrollExportLines(
  rows: PayrollExportTimesheetRow[],
  payRuleForRow: (row: PayrollExportTimesheetRow) => PayRateRule | null,
  lookups: PayrollCsvProjectLookups = EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS
): PayrollCsvExportLine[] {
  const waLines: PayrollCsvExportLine[] = [];
  const otherLines: PayrollCsvExportLine[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const payRule = payRuleForRow(row);
    const lines = buildPayrollExportLinesForTimesheet(row, payRule, lookups);
    if (isWaPayrollExportContext(payRule, row.worker_state)) {
      waLines.push(...lines);
    } else {
      otherLines.push(...lines);
    }
  }
  return [...consolidateWaDailyCategoryLines(waLines), ...otherLines];
}

function resolveTimesheetLeaveTypeForExport(
  row: PayrollExportTimesheetRow
): string | null {
  const joined = safeTrim(row.leave_request_leave_type);
  if (joined) return joined;

  const leaveDisplay = resolveLeaveTimesheetDisplay(row);
  if (leaveDisplay?.leaveType) return leaveDisplay.leaveType;

  return null;
}

function resolveLeavePayrollCategory(
  row: PayrollExportTimesheetRow,
  category: TimesheetLineCategory,
  label: string | null | undefined
): string {
  // Prefer the real leave_requests / notes leave type over a stale line category
  // (calculateTimesheetPay previously hardcoded leave days as annual_leave).
  const leaveType = resolveTimesheetLeaveTypeForExport(row);
  if (leaveType) {
    return mapLeaveTypeToPayrollCategory(leaveType);
  }

  if (category === "sick_leave" || category === "personal_leave" || category === "carers_leave") {
    return "Personal Leave Pay";
  }
  if (category === "annual_leave") {
    return PAYROLL_ANNUAL_LEAVE_PAY_CATEGORY;
  }
  if (category !== "work") {
    return (
      LEAVE_LINE_TO_PAYROLL_CATEGORY[category] ??
      safeTrim(label) ??
      "Personal Leave Pay"
    );
  }

  return mapLeaveTypeToPayrollCategory(safeTrim(label)) || "Personal Leave Pay";
}

function pushLine(
  lines: PayrollCsvExportLine[],
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  payrollCategory: string | null | undefined,
  units: number,
  isNsw = false,
  allowZero = false
): void {
  if (!Number.isFinite(units) || units < 0) return;
  if (units <= 0 && !allowZero) return;

  const { firstName, lastName } = resolveEmployeeNames(row);
  const { jobName, job } = resolveJobFields(row, lookups);

  const category = finalizeExportPayrollCategory(payrollCategory, isNsw) || "Base Hourly";
  if (isNsw && isNswLeadingHandPayrollCategory(category)) return;
  lines.push({
    employeeFirstName: firstName || "",
    employeeLastName: lastName || "",
    payrollCategory: category,
    date: formatPayrollExportDate(row.work_date),
    jobName: jobName || "",
    job: job || "",
    units:
      units <= 0
        ? 0
        : isAacPayrollCategory(category)
          ? roundAacUnits(units)
          : roundUnits(units),
  });
}

function pushLeaveExportLine(
  lines: PayrollCsvExportLine[],
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  payrollCategory: string,
  units: number,
  options?: { isWa?: boolean; isAct?: boolean; isNsw?: boolean }
): void {
  const isWa = options?.isWa === true;
  const isAct = options?.isAct === true;
  const isNsw = options?.isNsw === true;

  // Annual Leave always exports two fixed ordinary-hour lines — ignore saved day hours.
  // Loading is emitted as fixed report hours alongside pay (no percentage calculation).
  if (isAnnualLeavePayrollCategory(payrollCategory)) {
    const annualHours = isWa
      ? WA_LEAVE_DAY_HOURS
      : isNsw
        ? NSW_LEAVE_REPORT_HOURS
        : isAct
          ? ACT_LEAVE_REPORT_HOURS
          : WA_LEAVE_DAY_HOURS;
    const annualPayCategory = isAct
      ? ACT_MYOB_CATEGORIES.annualLeavePay
      : isNsw
        ? NSW_MYOB_CATEGORIES.annualLeavePay
        : PAYROLL_ANNUAL_LEAVE_PAY_CATEGORY;
    const annualLoadingCategory = isAct
      ? ACT_MYOB_CATEGORIES.annualLeaveLoading
      : isNsw
        ? NSW_MYOB_CATEGORIES.annualLeaveLoading
        : PAYROLL_ANNUAL_LEAVE_LOADING_CATEGORY;
    pushLine(lines, row, lookups, annualPayCategory, annualHours, isNsw);
    pushLine(lines, row, lookups, annualLoadingCategory, annualHours, isNsw);
    return;
  }

  if (isWa && isWaLeaveWithoutPayLabel(payrollCategory)) {
    pushLine(
      lines,
      row,
      lookups,
      WA_MYOB_CATEGORIES.leaveWithoutPay,
      resolveWaLeaveWithoutPayReportHours(),
      false,
      true
    );
    return;
  }

  let leaveUnits = units;
  if (isWa) leaveUnits = capWaLeaveHours(units);
  if (isAct) leaveUnits = capActLeaveReportHours(units);
  if (isNsw) leaveUnits = capNswLeaveReportHours(units);

  // ACT public holiday / RDO / personal leave always report as 7.6 when any hours present.
  if (
    isAct &&
    leaveUnits > 0 &&
    (payrollCategory === ACT_MYOB_CATEGORIES.publicHoliday ||
      payrollCategory === ACT_MYOB_CATEGORIES.rdoTaken ||
      payrollCategory === ACT_MYOB_CATEGORIES.personalLeavePay)
  ) {
    leaveUnits = ACT_LEAVE_REPORT_HOURS;
  }

  // NSW public holiday / RDO / personal leave always report as 7.2 when any hours present.
  if (
    isNsw &&
    leaveUnits > 0 &&
    (payrollCategory === NSW_MYOB_CATEGORIES.publicHoliday ||
      payrollCategory === NSW_MYOB_CATEGORIES.rdoTaken ||
      payrollCategory === NSW_MYOB_CATEGORIES.personalLeavePay)
  ) {
    leaveUnits = NSW_LEAVE_REPORT_HOURS;
  }

  pushLine(lines, row, lookups, payrollCategory, leaveUnits, isNsw);
}

function resolveWaLeavePayrollCategory(
  row: PayrollExportTimesheetRow,
  category: TimesheetLineCategory,
  label: string
): string {
  // Always translate from the actual leave type first so Sick never becomes
  // Annual Leave Pay / Annual Leave Loading under WA rules.
  const leaveType = resolveTimesheetLeaveTypeForExport(row);
  if (leaveType) {
    return mapWaLeaveTypeToPayrollCategory(leaveType);
  }
  if (
    category === "sick_leave" ||
    category === "personal_leave" ||
    category === "carers_leave"
  ) {
    return WA_MYOB_CATEGORIES.personalLeavePay;
  }
  const mapped = resolveLeavePayrollCategory(row, category, label);
  return mapWaLeaveTypeToPayrollCategory(mapped);
}

function resolveActLeavePayrollCategory(
  row: PayrollExportTimesheetRow,
  category: TimesheetLineCategory,
  label: string
): string {
  const leaveType = resolveTimesheetLeaveTypeForExport(row);
  if (leaveType) {
    return mapActLeaveTypeToPayrollCategory(leaveType);
  }
  if (
    category === "sick_leave" ||
    category === "personal_leave" ||
    category === "carers_leave"
  ) {
    return ACT_MYOB_CATEGORIES.personalLeavePay;
  }
  const mapped = resolveLeavePayrollCategory(row, category, label);
  return mapActLeaveTypeToPayrollCategory(mapped);
}

function resolveNswLeavePayrollCategory(
  row: PayrollExportTimesheetRow,
  category: TimesheetLineCategory,
  label: string
): string {
  const leaveType = resolveTimesheetLeaveTypeForExport(row);
  if (leaveType) {
    return mapNswLeaveTypeToPayrollCategory(leaveType);
  }
  if (
    category === "sick_leave" ||
    category === "personal_leave" ||
    category === "carers_leave"
  ) {
    return NSW_MYOB_CATEGORIES.personalLeavePay;
  }
  const mapped = resolveLeavePayrollCategory(row, category, label);
  return mapNswLeaveTypeToPayrollCategory(mapped);
}

function buildLeaveExportLines(
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  breakdown: TimesheetPayBreakdown | null,
  options?: { isWa?: boolean; isAct?: boolean; isNsw?: boolean }
): PayrollCsvExportLine[] {
  const isWa = options?.isWa === true;
  const isAct = options?.isAct === true;
  const isNsw = options?.isNsw === true;
  const lines: PayrollCsvExportLine[] = [];
  const mapCategory = isAct
    ? resolveActLeavePayrollCategory
    : isNsw
      ? resolveNswLeavePayrollCategory
      : isWa
        ? resolveWaLeavePayrollCategory
        : resolveLeavePayrollCategory;

  const keepZeroWaLeaveWithoutPay = (category: string, label: string, hours: number) =>
    isWa &&
    hours <= 0 &&
    (category === "leave_without_pay" ||
      isWaLeaveWithoutPayLabel(label) ||
      isWaLeaveWithoutPayLabel(resolveTimesheetLeaveTypeForExport(row)));

  if (breakdown) {
    for (const item of breakdown.line_items) {
      if (!isLeaveLineCategory(item.category)) continue;
      if (
        item.hours <= 0 &&
        !keepZeroWaLeaveWithoutPay(item.category, item.label, item.hours)
      ) {
        continue;
      }
      const payrollCategory = mapCategory(row, item.category, item.label);
      pushLeaveExportLine(lines, row, lookups, payrollCategory, item.hours, {
        isWa,
        isAct,
        isNsw,
      });
    }
    if (!(isWa && lines.length === 0)) return lines;
  }

  for (const item of resolveTimesheetLineItems(row)) {
    if (!isLeaveLineCategory(item.category)) continue;
    if (
      item.hours <= 0 &&
      !keepZeroWaLeaveWithoutPay(
        item.category,
        LEAVE_LINE_TO_PAYROLL_CATEGORY[item.category],
        item.hours
      )
    ) {
      continue;
    }
    pushLeaveExportLine(
      lines,
      row,
      lookups,
      mapCategory(
        row,
        item.category,
        LEAVE_LINE_TO_PAYROLL_CATEGORY[item.category]
      ),
      item.hours,
      { isWa, isAct, isNsw }
    );
  }

  const leaveType =
    resolveTimesheetLeaveTypeForExport(row) ||
    resolveLeaveTimesheetDisplay(row)?.leaveType ||
    null;
  if (lines.length === 0 && leaveType) {
    const totals = resolveTimesheetDisplayTotals(row);
    const leaveCategory = isAct
      ? mapActLeaveTypeToPayrollCategory(leaveType)
      : isNsw
        ? mapNswLeaveTypeToPayrollCategory(leaveType)
        : isWa
          ? mapWaLeaveTypeToPayrollCategory(leaveType)
          : mapLeaveTypeToPayrollCategory(leaveType);
    pushLeaveExportLine(
      lines,
      row,
      lookups,
      leaveCategory,
      totals.dailyTotalHours,
      { isWa, isAct, isNsw }
    );
  }

  return lines;
}

function buildWorkAndAllowanceExportLines(
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups,
  payRule: PayRateRule,
  breakdown: TimesheetPayBreakdown
): PayrollCsvExportLine[] {
  const lines: PayrollCsvExportLine[] = [];
  const categories = resolvePayrollCategoryNames(payRule, {
    isApprentice: row.worker_is_apprentice ?? false,
    workerState: row.worker_state,
  });
  const isNsw = isNswPayrollExportContext(payRule, row.worker_state);
  const isWa = isWaPayrollExportContext(payRule, row.worker_state);
  const isAct = isActPayrollExportContext(payRule, row.worker_state);
  const shiftHours = resolveWorkedShiftHours(row, breakdown);
  const workedDay = hasWorkedPayLines(breakdown);

  if (!workedDay) {
    return lines;
  }

  if (isWa) {
    pushWaWorkExportLines(
      lines,
      row,
      lookups,
      resolveWaExportShiftHours(row, shiftHours)
    );
    return lines;
  }

  if (isAct) {
    pushActWorkExportLines(lines, row, lookups, shiftHours);
    return lines;
  }

  if (isNsw) {
    pushNswWorkExportLines(lines, row, lookups, shiftHours);
    return lines;
  }

  if (breakdown.base_hours > 0) {
    pushLine(lines, row, lookups, categories.baseHourly, breakdown.base_hours, isNsw);
  }

  if (breakdown.overtime_hours > 0) {
    pushLine(lines, row, lookups, categories.overtime, breakdown.overtime_hours, isNsw);
  }

  injectDailyAllowanceRows(
    lines,
    row,
    lookups,
    shiftHours,
    categories,
    resolveMealAllowanceThreshold(payRule.meal_allowance_threshold),
    isNsw,
    {
      includeAac: (payRule.productivity_allowance_hourly ?? 0) > 0,
      aacHours: resolveAacExportHours(row, breakdown),
    }
  );

  if (breakdown.hsr_allowance_pay > 0 && shiftHours > 0) {
    pushLine(lines, row, lookups, categories.hsr, shiftHours, isNsw);
  }

  return lines;
}

function buildFallbackWorkExportLines(
  row: PayrollExportTimesheetRow,
  lookups: PayrollCsvProjectLookups
): PayrollCsvExportLine[] {
  const lines: PayrollCsvExportLine[] = [];
  const categories = resolvePayrollCategoryNames(null, {
    isApprentice: row.worker_is_apprentice ?? false,
    workerState: row.worker_state,
  });
  const isNsw = isNswPayrollExportContext(null, row.worker_state);
  const isWa = isWaPayrollExportContext(null, row.worker_state);
  const isAct = isActPayrollExportContext(null, row.worker_state);
  const totals = resolveTimesheetDisplayTotals(row);
  const shiftHours = Math.max(0, roundUnits(totals.workHours));

  if (!isWa && shiftHours <= 0) return lines;
  if (isWa && resolveWaExportShiftHours(row, shiftHours) <= 0) return lines;

  if (isWa) {
    pushWaWorkExportLines(
      lines,
      row,
      lookups,
      resolveWaExportShiftHours(row, shiftHours)
    );
    return lines;
  }

  if (isAct) {
    pushActWorkExportLines(lines, row, lookups, shiftHours);
    return lines;
  }

  if (isNsw) {
    pushNswWorkExportLines(lines, row, lookups, shiftHours);
    return lines;
  }

  const baseHours = Math.min(8, shiftHours);
  const overtimeHours = Math.max(0, roundUnits(shiftHours - 8));

  if (baseHours > 0) {
    pushLine(lines, row, lookups, categories.baseHourly, baseHours, isNsw);
  }
  if (overtimeHours > 0) {
    pushLine(lines, row, lookups, categories.overtime, overtimeHours, isNsw);
  }

  if (baseHours > 0 || overtimeHours > 0) {
    injectDailyAllowanceRows(
      lines,
      row,
      lookups,
      shiftHours,
      categories,
      MEAL_ALLOWANCE_HOURS_THRESHOLD,
      isNsw,
      {
        includeAac: isNsw,
        aacHours: resolveAacExportHours(row, null),
      }
    );
  }

  return lines;
}

/** Build itemized Payroll V2 rows for a single timesheet. */
export function buildPayrollExportLinesForTimesheet(
  row: PayrollExportTimesheetRow | null | undefined,
  payRule: PayRateRule | null,
  projectsOrLookups: DbProject[] | PayrollCsvProjectLookups = []
): PayrollCsvExportLine[] {
  if (!row) return [];

  const lookups = resolvePayrollCsvProjectLookups(projectsOrLookups);
  const breakdown = payRule
    ? calculateTimesheetPay(row, payRule, {
        hsrApplicable: row.worker_is_hsr ?? false,
        isApprentice: row.worker_is_apprentice ?? false,
        hasCompanyVehicle: row.worker_has_company_vehicle ?? false,
      })
    : null;

  const isWa = isWaPayrollExportContext(payRule, row.worker_state);
  const isAct = isActPayrollExportContext(payRule, row.worker_state);
  const isNsw = isNswPayrollExportContext(payRule, row.worker_state);
  const leaveLines = buildLeaveExportLines(row, lookups, breakdown, {
    isWa,
    isAct,
    isNsw,
  });
  let workLines =
    breakdown && payRule && hasWorkedPayLines(breakdown)
      ? buildWorkAndAllowanceExportLines(row, lookups, payRule, breakdown)
      : breakdown && payRule
        ? []
        : buildFallbackWorkExportLines(row, lookups);

  // A resolved pay rule with no base/overtime split used to skip wa.ts and
  // dump the whole day as Base Hourly. Leave days stay on their leave category.
  const waLeaveType = isWa ? resolveTimesheetLeaveTypeForExport(row) : null;
  if (
    isWa &&
    workLines.length === 0 &&
    !waLeaveType &&
    !shouldSuppressWorkExportForLeaveRow(row)
  ) {
    const waHours = resolveWaExportShiftHours(row, 0);
    if (waHours > 0) {
      const waLines: PayrollCsvExportLine[] = [];
      pushWaWorkExportLines(waLines, row, lookups, waHours);
      workLines = waLines;
    }
  }

  // WA leave rows (sick, annual, RDO, public holiday, picnic) export only
  // their leave category. Drop Base Hourly / overtime that came from the
  // same hours being classified as a worked shift.
  if (isWa && shouldSuppressWorkExportForLeaveRow(row)) {
    workLines = [];
  }

  // RDO days are leave rows (no work allowance path) but still earn travel.
  const rdoTravelLines: PayrollCsvExportLine[] = [];
  if (isAct || isNsw) {
    pushRdoTravelAllowanceLines(rdoTravelLines, row, lookups, { isAct, isNsw });
  }

  const combined = [...workLines, ...leaveLines, ...rdoTravelLines];

  if (combined.length > 0) {
    return combined;
  }

  const totals = resolveTimesheetDisplayTotals(row);
  const fallbackHours = Math.max(0, roundUnits(totals.workHours || totals.dailyTotalHours));
  if (fallbackHours > 0 && fallbackHours < 24) {
    const fallback: PayrollCsvExportLine[] = [];
    const isAct = isActPayrollExportContext(payRule, row.worker_state);
    const nswFallback = isNswPayrollExportContext(payRule, row.worker_state);
    if (isWa) {
      const waLeaveType = resolveTimesheetLeaveTypeForExport(row);
      if (!waLeaveType && shouldSuppressWorkExportForLeaveRow(row)) {
        return fallback;
      }
      if (waLeaveType) {
        const storedLeave = Math.max(
          0,
          roundUnits(
            Number(row.daily_total_hours ?? row.total_hours ?? row.work_hours ?? 0)
          )
        );
        const leaveUnits =
          storedLeave > 0 && storedLeave < 24 ? storedLeave : WA_LEAVE_DAY_HOURS;
        pushLeaveExportLine(
          fallback,
          row,
          lookups,
          mapWaLeaveTypeToPayrollCategory(waLeaveType),
          leaveUnits,
          { isWa: true }
        );
        return fallback;
      }
      const waHours = resolveWaExportShiftHours(row, fallbackHours);
      if (waHours > 0) {
        pushWaWorkExportLines(fallback, row, lookups, waHours);
        return fallback;
      }
    }
    if (isAct) {
      pushActWorkExportLines(fallback, row, lookups, fallbackHours);
      return fallback;
    }
    if (nswFallback) {
      pushNswWorkExportLines(fallback, row, lookups, fallbackHours);
      return fallback;
    }
    pushLine(
      fallback,
      row,
      lookups,
      resolvePayrollCategoryNames(payRule, {
        isApprentice: row.worker_is_apprentice ?? false,
        workerState: row.worker_state,
      }).baseHourly,
      fallbackHours,
      false
    );
    return fallback;
  }

  return combined;
}

/**
 * After per-day ACT lines are built, inject Leading Hand 6-10 once per
 * worker-week (1 unit) when the week includes worked days and is not leave-only.
 */
export function injectActWeeklyLeadingHandLines(
  rows: PayrollExportTimesheetRow[],
  existingLines: PayrollCsvExportLine[],
  payRuleLookup?: (row: PayrollExportTimesheetRow) => PayRateRule | null,
  lookups: PayrollCsvProjectLookups = EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS
): PayrollCsvExportLine[] {
  const actRows = rows.filter((row) =>
    isActPayrollExportContext(
      payRuleLookup?.(row) ?? null,
      row.worker_state
    )
  );
  if (actRows.length === 0) return existingLines;

  const weekInputs = actRows.map((row) => {
    const leaveType = resolveTimesheetLeaveTypeForExport(row);
    const totals = resolveTimesheetDisplayTotals(row);
    const isLeaveDay = Boolean(leaveType) || totals.workHours <= 0;
    const { jobName, job } = resolveJobFields(row, lookups);
    return {
      workerId: row.worker_id,
      workerName: row.worker_name,
      workerFirstName: row.worker_first_name,
      workerLastName: row.worker_last_name,
      workDate: row.work_date,
      isLeaveDay,
      hasWorkHours: totals.workHours > 0 && !leaveType,
      isLeadingHand: isLeadingHandWorker(row),
      job,
      jobName,
    };
  });

  const weekly = buildActWeeklyLeadingHandRows(weekInputs);
  if (weekly.length === 0) return existingLines;

  const lines = [...existingLines];
  for (const entry of weekly) {
    lines.push({
      employeeFirstName: entry.employeeFirstName,
      employeeLastName: entry.employeeLastName,
      payrollCategory: ACT_MYOB_CATEGORIES.leadingHand,
      date: formatPayrollExportDate(entry.date),
      jobName: entry.jobName,
      // Never fall back to raw project name in the Job column.
      job: entry.job,
      units: 1,
    });
  }
  return lines;
}

/** Drop NSW Leading Hand rows (including zero-unit leftovers) from any export. */
export function omitNswLeadingHandExportLines(
  lines: PayrollCsvExportLine[]
): PayrollCsvExportLine[] {
  return (Array.isArray(lines) ? lines : []).filter(
    (line) => !isNswLeadingHandPayrollCategory(line?.payrollCategory)
  );
}

/**
 * After per-day NSW lines are built, inject Safety on site (1 unit / week).
 * Leading Hand is never added, even when the worker is tagged Leading Hand.
 */
export function injectNswWeeklyAllowanceLines(
  rows: PayrollExportTimesheetRow[],
  existingLines: PayrollCsvExportLine[],
  payRuleLookup?: (row: PayrollExportTimesheetRow) => PayRateRule | null,
  lookups: PayrollCsvProjectLookups = EMPTY_PAYROLL_CSV_PROJECT_LOOKUPS
): PayrollCsvExportLine[] {
  const nswRows = rows.filter((row) =>
    isNswPayrollExportContext(
      payRuleLookup?.(row) ?? null,
      row.worker_state
    )
  );
  if (nswRows.length === 0) return omitNswLeadingHandExportLines(existingLines);

  const weekInputs = nswRows.map((row) => {
    const leaveType = resolveTimesheetLeaveTypeForExport(row);
    const totals = resolveTimesheetDisplayTotals(row);
    const { jobName, job } = resolveJobFields(row, lookups);
    return {
      workerId: row.worker_id,
      workerName: row.worker_name,
      workerFirstName: row.worker_first_name,
      workerLastName: row.worker_last_name,
      workDate: row.work_date,
      hasWorkHours: totals.workHours > 0 && !leaveType,
      // Flag is ignored by the NSW builder; pass false so it cannot be reintroduced.
      isLeadingHand: isNswLeadingHandWorker(row),
      job,
      jobName,
    };
  });

  const weekly = buildNswWeeklyAllowanceRows(weekInputs);
  const lines = [...(Array.isArray(existingLines) ? existingLines : [])];
  for (const entry of weekly ?? []) {
    if (isNswLeadingHandPayrollCategory(entry.category)) continue;
    lines.push({
      employeeFirstName: entry.employeeFirstName,
      employeeLastName: entry.employeeLastName,
      payrollCategory: entry.category,
      date: formatPayrollExportDate(entry.date),
      jobName: entry.jobName,
      // Never fall back to raw project name in the Job column.
      job: entry.job,
      units: 1,
    });
  }
  return omitNswLeadingHandExportLines(lines);
}

export function escapePayrollCsvValue(value: string | number | null | undefined): string {
  const text = value == null ? "" : String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function escapePayrollTxtValue(value: string | number | null | undefined): string {
  const text = value == null ? "" : String(value);
  if (/[\t\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function payrollExportLineToMyobCells(line: PayrollCsvExportLine): string[] {
  return [
    safeTrim(line?.employeeLastName),
    safeTrim(line?.employeeFirstName),
    safeTrim(line?.payrollCategory),
    // Prefer resolved project job code; name only when no code exists.
    safeTrim(line?.job) || safeTrim(line?.jobName),
    safeTrim(line?.date),
    formatPayrollExportUnitsValue(line?.units, line?.payrollCategory),
  ];
}

export function payrollExportLineToCsvCells(
  line: PayrollCsvExportLine,
  _rowNumber?: number
): string[] {
  return payrollExportLineToMyobCells(line);
}

function joinExportLines(header: string, rows: string[], delimiter: "\n" | "\r\n"): string {
  return [header, ...rows].join(delimiter) + delimiter;
}

export function buildPayrollTimesheetExportCsvFromLines(
  lines: PayrollCsvExportLine[]
): string {
  const sortedLines = sortPayrollExportLines(omitNswLeadingHandExportLines(lines));
  const dataRows = sortedLines.map((line) =>
    payrollExportLineToMyobCells(line).map(escapePayrollCsvValue).join(",")
  );
  return joinExportLines(PAYROLL_CSV_V2_HEADER, dataRows, "\r\n");
}

export function buildPayrollTimesheetExportMyobTxtFromLines(
  lines: PayrollCsvExportLine[]
): string {
  const sortedLines = sortPayrollExportLines(omitNswLeadingHandExportLines(lines));
  const dataRows = sortedLines.map((line) =>
    payrollExportLineToMyobCells(line).map(escapePayrollTxtValue).join("\t")
  );
  return joinExportLines(MYOB_TIMESHEET_TXT_HEADER, dataRows, "\r\n");
}
