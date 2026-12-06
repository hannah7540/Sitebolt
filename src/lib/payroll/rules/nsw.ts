import { PUBLIC_HOLIDAYS_2026 } from "@/lib/company-calendar-2026";
import { normalizeApprenticeYear, type ApprenticeYear } from "@/lib/worker-apprentice";
import { isWeekdayIso } from "@/lib/scheduler-utils";
import { normalizeWorkerStateRegion } from "@/lib/worker-state-region";

/**
 * Exact MYOB payroll category labels for NSW exports.
 * Do not change casing, spaces, or punctuation.
 */
export const NSW_MYOB_CATEGORIES = {
  baseHourly: "Base Hourly",
  overtime20: "Overtime (2x)",
  publicHoliday: "Public Holiday",
  siteAllowance: "Site Allowance 2026",
  travel: "Travel NSW",
  meal: "Meal Allowance NSW 2025",
  leadingHand1to10: "Leading Hand 1-10",
  leadingHand10Plus: "Leading Hand 10+",
  aac: "AAC",
  safetyOnSite: "Safety on site",
  hsrAllowance: "HSR Allowance",
  rdoTaken: "RDO Taken",
  personalLeavePay: "Personal Leave Pay",
  annualLeavePay: "Annual Leave Pay",
  annualLeaveLoading: "Annual Leave Loading",
  travelStage1: "Travel Allowance Stage 1",
  travelStage2: "Travel Allowance Stage 2",
  travelStage3: "Travel Allowance Stage 3",
  travelStage4: "Travel Allowance Stage 4",
  siteStage1: "Site Allowance Stage 1",
  siteStage2: "Site Allowance Stage 2",
  siteStage3: "Site Allowance Stage 3",
  siteStage4: "Site Allowance Stage 4",
  leaveWithoutPay: "Leave Without Pay",
} as const;

/** Ordinary hours shown on the MYOB report (8h day concept → 7.2 reported). */
export const NSW_REPORT_ORDINARY_HOURS = 7.2;
/** First OT band starts after this many worked hours Mon–Fri. */
export const NSW_BASE_THRESHOLD_HOURS = 8;
export const NSW_MEAL_THRESHOLD_HOURS = 10;
export const NSW_LEAVE_DAY_HOURS = 8;
export const NSW_LEAVE_REPORT_HOURS = 7.2;
/** Conceptual weekly RDO accrual (not exported as a line). */
export const NSW_WEEKLY_RDO_ACCRUAL_HOURS = 0.8;
export const NSW_WEEKLY_TOTAL_HOURS = 36;

export function isNswWorkerState(state: string | null | undefined): boolean {
  return normalizeWorkerStateRegion(state) === "NSW";
}

export function isNswPayRuleName(name: string | null | undefined): boolean {
  const normalized = String(name ?? "").trim().toUpperCase();
  if (!normalized) return false;
  return (
    normalized.startsWith("NSW") ||
    /(^|[^A-Z])NSW([^A-Z]|$)/.test(normalized)
  );
}

export function isNswTimesheetJurisdiction(input: {
  workerState?: string | null;
  payRuleName?: string | null;
}): boolean {
  return isNswWorkerState(input.workerState) || isNswPayRuleName(input.payRuleName);
}

export function isNswPublicHolidayDate(isoDate: string): boolean {
  const day = isoDate.slice(0, 10);
  return PUBLIC_HOLIDAYS_2026.some(
    (row) =>
      row.date === day &&
      row.day_type === "public_holiday" &&
      row.state === "NSW"
  );
}

export function isNswWeekendOrHoliday(isoDate: string): boolean {
  return !isWeekdayIso(isoDate) || isNswPublicHolidayDate(isoDate);
}

export function roundNswUnits(value: number): number {
  return Math.round(value * 10) / 10;
}

export function roundNswAacUnits(value: number): number {
  return Math.round(value * 100) / 100;
}

export type NswWorkHourSplit = {
  /** Hours that count toward Base before report capping (≤ 8 Mon–Fri). */
  baseWorked: number;
  /** Base hours as shown on MYOB report (≤ 7.2). */
  baseReport: number;
  overtime20: number;
};

/**
 * Mon–Fri: first 8 → base (report-capped 7.2), after 8 → OT 2x.
 * Weekend / NSW public holiday: all hours → OT 2x.
 */
export function calculateNswWorkHours(
  totalHours: number,
  weekendOrHoliday: boolean
): NswWorkHourSplit {
  const hours = Number.isFinite(totalHours) ? Math.max(0, totalHours) : 0;
  if (hours <= 0) {
    return { baseWorked: 0, baseReport: 0, overtime20: 0 };
  }

  if (weekendOrHoliday) {
    return {
      baseWorked: 0,
      baseReport: 0,
      overtime20: roundNswUnits(hours),
    };
  }

  const baseWorked = roundNswUnits(Math.min(hours, NSW_BASE_THRESHOLD_HOURS));
  const baseReport = roundNswUnits(Math.min(baseWorked, NSW_REPORT_ORDINARY_HOURS));
  const overtime20 = roundNswUnits(Math.max(0, hours - NSW_BASE_THRESHOLD_HOURS));

  return { baseWorked, baseReport, overtime20 };
}

export function capNswLeaveReportHours(hours: number): number {
  const safe = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  return roundNswUnits(Math.min(safe, NSW_LEAVE_REPORT_HOURS));
}

/** Tech / Tech Day tasks skip apprentice stage travel/site allowances. */
export function isNswTechTask(taskOrTrade: string | null | undefined): boolean {
  const normalized = String(taskOrTrade ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  return normalized === "tech" || normalized === "tech day";
}

function normalizeTagKey(name: string | null | undefined): string {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function isNswHsrTagName(name: string | null | undefined): boolean {
  const key = normalizeTagKey(name);
  return key === "hsr" || key === "hsr allowance";
}

export function isNswHsrWorker(input: {
  worker_is_hsr?: boolean;
  worker_tags?: string[] | null;
}): boolean {
  if (input.worker_is_hsr) return true;
  return (input.worker_tags ?? []).some((tag) => isNswHsrTagName(tag));
}

export type NswLeadingHandTier = "1-10" | "10+";

/** True when any worker tag/role contains "Leading Hand" (case-insensitive). */
export function isNswLeadingHandTagName(name: string | null | undefined): boolean {
  return /leading\s*hand/i.test(String(name ?? "").trim());
}

export function isNswLeadingHandWorker(input: {
  worker_is_leading_hand?: boolean;
  worker_tags?: string[] | null;
  worker_trade?: string | null;
}): boolean {
  if (input.worker_is_leading_hand) return true;
  if ((input.worker_tags ?? []).some((tag) => isNswLeadingHandTagName(tag))) {
    return true;
  }
  return isNswLeadingHandTagName(input.worker_trade);
}

/**
 * @deprecated NSW Leading Hands now receive both 1-10 and 10+ weekly units.
 * Kept for callers that still inspect explicit tier tags.
 */
export function resolveNswLeadingHandTier(
  tags: string[] | null | undefined
): NswLeadingHandTier | null {
  let has1to10 = false;
  let has10Plus = false;
  let hasGeneric = false;

  for (const tag of tags ?? []) {
    const key = normalizeTagKey(tag);
    if (
      key === "leading hand 10+" ||
      key === "leading hand 10 +" ||
      key === "leading hand 10plus" ||
      key === "lh 10+"
    ) {
      has10Plus = true;
      continue;
    }
    if (
      key === "leading hand 1-10" ||
      key === "leading hand 1 - 10" ||
      key === "lh 1-10"
    ) {
      has1to10 = true;
      continue;
    }
    if (isNswLeadingHandTagName(tag)) {
      hasGeneric = true;
    }
  }

  // Prefer the more specific 10+ tier when both are present.
  if (has10Plus) return "10+";
  if (has1to10) return "1-10";
  // Generic Leading Hand tag implies both weekly allowances (handled by builder).
  if (hasGeneric) return "1-10";
  return null;
}

export function resolveNswApprenticeTravelCategory(
  apprenticeYear: unknown
): string | null {
  const year = normalizeApprenticeYear(apprenticeYear);
  if (year == null) return null;
  const map: Record<ApprenticeYear, string> = {
    1: NSW_MYOB_CATEGORIES.travelStage1,
    2: NSW_MYOB_CATEGORIES.travelStage2,
    3: NSW_MYOB_CATEGORIES.travelStage3,
    4: NSW_MYOB_CATEGORIES.travelStage4,
  };
  return map[year];
}

export function resolveNswApprenticeSiteCategory(
  apprenticeYear: unknown
): string | null {
  const year = normalizeApprenticeYear(apprenticeYear);
  if (year == null) return null;
  const map: Record<ApprenticeYear, string> = {
    1: NSW_MYOB_CATEGORIES.siteStage1,
    2: NSW_MYOB_CATEGORIES.siteStage2,
    3: NSW_MYOB_CATEGORIES.siteStage3,
    4: NSW_MYOB_CATEGORIES.siteStage4,
  };
  return map[year];
}

/**
 * Non-apprentice Travel NSW eligibility (1 unit / day).
 * Eligible on worked days and RDO days; excluded on any other leave.
 * Apprentices never receive Travel NSW — they use stage allowances instead.
 */
export function resolveNswTravelCategory(input: {
  isApprentice?: boolean;
  hasCompanyVehicle?: boolean;
  /** True when the day is any leave (including RDO). */
  isLeaveDay?: boolean;
  /** True when the leave day is RDO / Flexi RDO. */
  isRdoDay?: boolean;
  /**
   * @deprecated Prefer isLeaveDay + isRdoDay.
   * When true without isRdoDay, treated as disqualifying (non-RDO) leave.
   */
  isLeaveOrRdoDay?: boolean;
}): string | null {
  if (input.isApprentice || input.hasCompanyVehicle) return null;

  const isLeaveDay = input.isLeaveDay ?? input.isLeaveOrRdoDay ?? false;
  const isRdoDay = input.isRdoDay ?? false;
  if (isLeaveDay && !isRdoDay) return null;

  return NSW_MYOB_CATEGORIES.travel;
}

/**
 * Apprentice stage Travel + Site allowance categories.
 * - Travel Stage 1–4: eligible on worked days and RDO; excluded on other leave.
 * - Site Stage 1–4: eligible on worked days only; excluded on any leave (incl. RDO).
 * Also excluded for company vehicle and Tech / Tech Day tasks.
 */
export function resolveNswApprenticeStageCategories(input: {
  isApprentice?: boolean;
  apprenticeYear?: unknown;
  hasCompanyVehicle?: boolean;
  isLeaveDay?: boolean;
  isRdoDay?: boolean;
  /**
   * @deprecated Prefer isLeaveDay + isRdoDay.
   * When true without isRdoDay, treated as disqualifying leave for both.
   */
  isLeaveOrRdoDay?: boolean;
  workerTrade?: string | null;
}): { travel: string | null; site: string | null } | null {
  if (!input.isApprentice) return null;
  if (input.hasCompanyVehicle) return null;
  if (isNswTechTask(input.workerTrade)) return null;

  const isLeaveDay = input.isLeaveDay ?? input.isLeaveOrRdoDay ?? false;
  const isRdoDay = input.isRdoDay ?? false;
  const travelEligible = !isLeaveDay || isRdoDay;
  const siteEligible = !isLeaveDay;

  const travel = travelEligible
    ? resolveNswApprenticeTravelCategory(input.apprenticeYear)
    : null;
  const site = siteEligible
    ? resolveNswApprenticeSiteCategory(input.apprenticeYear)
    : null;

  if (!travel && !site) return null;
  return { travel, site };
}

/**
 * Map leave labels to exact NSW MYOB categories.
 * Sick / personal / carers → Personal Leave Pay.
 */
export function mapNswLeaveTypeToPayrollCategory(
  leaveType?: string | null
): string {
  const normalized = String(leaveType ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  if (
    normalized === "sick" ||
    normalized === "sick leave" ||
    normalized === "personal" ||
    normalized === "personal leave" ||
    normalized === "personal leave pay" ||
    normalized.includes("sick") ||
    normalized.includes("personal") ||
    normalized.includes("carer")
  ) {
    return NSW_MYOB_CATEGORIES.personalLeavePay;
  }

  if (normalized.includes("public")) {
    return NSW_MYOB_CATEGORIES.publicHoliday;
  }
  if (
    normalized.includes("without pay") ||
    normalized.includes("unpaid") ||
    normalized === "lwop"
  ) {
    return NSW_MYOB_CATEGORIES.leaveWithoutPay;
  }
  if (normalized.includes("rdo")) {
    return NSW_MYOB_CATEGORIES.rdoTaken;
  }
  if (
    normalized === "annual" ||
    normalized === "annual leave" ||
    normalized === "annual leave pay" ||
    normalized === "leave" ||
    (normalized.includes("annual") && !normalized.includes("loading"))
  ) {
    return NSW_MYOB_CATEGORIES.annualLeavePay;
  }

  return NSW_MYOB_CATEGORIES.personalLeavePay;
}

export function isNswLeaveOrRdoCategory(category: string | null | undefined): boolean {
  const value = String(category ?? "").trim();
  return (
    value === NSW_MYOB_CATEGORIES.annualLeavePay ||
    value === NSW_MYOB_CATEGORIES.annualLeaveLoading ||
    value === NSW_MYOB_CATEGORIES.personalLeavePay ||
    value === NSW_MYOB_CATEGORIES.publicHoliday ||
    value === NSW_MYOB_CATEGORIES.rdoTaken ||
    value === NSW_MYOB_CATEGORIES.leaveWithoutPay
  );
}

/** Monday (UTC-safe local parse) ISO date for week keying. */
export function nswWeekStartIso(isoDate: string): string {
  const day = isoDate.slice(0, 10);
  const date = new Date(`${day}T12:00:00`);
  if (Number.isNaN(date.getTime())) return day;
  const dayOfWeek = date.getDay(); // 0 Sun … 6 Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  date.setDate(date.getDate() + diffToMonday);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export type NswWeeklyAllowanceDayInput = {
  workerId: string;
  workerName: string;
  workerFirstName?: string | null;
  workerLastName?: string | null;
  workDate: string;
  hasWorkHours: boolean;
  /** True when the worker has the Leading Hand tag/role. */
  isLeadingHand: boolean;
  /**
   * @deprecated Prefer `isLeadingHand`. Still accepted for older callers;
   * any non-null tier is treated as Leading Hand tagged.
   */
  leadingHandTier?: NswLeadingHandTier | null;
  job?: string | null;
  jobName?: string | null;
};

export type NswWeeklyAllowanceRow = {
  workerId: string;
  weekStart: string;
  employeeFirstName: string;
  employeeLastName: string;
  job: string;
  jobName: string;
  date: string;
  category: string;
};

/**
 * Weekly NSW allowance rows:
 * - Leading Hand tagged workers with ≥1 worked day: both
 *   `Leading Hand 1-10` and `Leading Hand 10+` (1 unit each), stamped on the
 *   first worked day with that day's project job code.
 * - Leave-only weeks: no Leading Hand allowances.
 * - Safety on site for every NSW worker with a work day (1 unit / week).
 */
export function buildNswWeeklyAllowanceRows(
  days: NswWeeklyAllowanceDayInput[]
): NswWeeklyAllowanceRow[] {
  type WeekBucket = {
    workerId: string;
    weekStart: string;
    employeeFirstName: string;
    employeeLastName: string;
    job: string;
    jobName: string;
    /** First worked day in the week (ISO). */
    firstWorkDate: string | null;
    hasWorkDay: boolean;
    isLeadingHand: boolean;
  };

  const buckets = new Map<string, WeekBucket>();

  for (const day of days) {
    const weekStart = nswWeekStartIso(day.workDate);
    const key = `${day.workerId}::${weekStart}`;
    const dayJob = String(day.job ?? "").trim();
    const dayJobName = String(day.jobName ?? "").trim();
    const workDate = String(day.workDate ?? "").trim().slice(0, 10);
    const isLeadingHand =
      day.isLeadingHand === true || day.leadingHandTier != null;
    const existing = buckets.get(key);

    if (!existing) {
      buckets.set(key, {
        workerId: day.workerId,
        weekStart,
        employeeFirstName: String(day.workerFirstName ?? "").trim(),
        employeeLastName:
          String(day.workerLastName ?? "").trim() ||
          String(day.workerName ?? "").trim(),
        job: day.hasWorkHours ? dayJob : "",
        jobName: day.hasWorkHours ? dayJobName : "",
        firstWorkDate: day.hasWorkHours && workDate ? workDate : null,
        hasWorkDay: day.hasWorkHours,
        isLeadingHand,
      });
      continue;
    }

    existing.isLeadingHand = existing.isLeadingHand || isLeadingHand;
    existing.hasWorkDay = existing.hasWorkDay || day.hasWorkHours;

    // Stamp Leading Hand / Safety rows on the first worked day + that day's job code.
    if (day.hasWorkHours && workDate) {
      const isEarlierWorkDay =
        !existing.firstWorkDate || workDate < existing.firstWorkDate;
      if (isEarlierWorkDay) {
        existing.firstWorkDate = workDate;
        existing.job = dayJob;
        existing.jobName = dayJobName;
      } else if (!existing.job && dayJob) {
        existing.job = dayJob;
        if (dayJobName) existing.jobName = dayJobName;
      }
    }
  }

  const rows: NswWeeklyAllowanceRow[] = [];

  for (const bucket of buckets.values()) {
    if (!bucket.hasWorkDay || !bucket.firstWorkDate) continue;

    const base = {
      workerId: bucket.workerId,
      weekStart: bucket.weekStart,
      employeeFirstName: bucket.employeeFirstName,
      employeeLastName: bucket.employeeLastName,
      job: bucket.job,
      jobName: bucket.jobName,
      date: bucket.firstWorkDate,
    };

    if (bucket.isLeadingHand) {
      rows.push({ ...base, category: NSW_MYOB_CATEGORIES.leadingHand1to10 });
      rows.push({ ...base, category: NSW_MYOB_CATEGORIES.leadingHand10Plus });
    }

    rows.push({ ...base, category: NSW_MYOB_CATEGORIES.safetyOnSite });
  }

  return rows;
}
