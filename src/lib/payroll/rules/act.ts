import { PUBLIC_HOLIDAYS_2026 } from "@/lib/company-calendar-2026";
import { normalizeApprenticeYear, type ApprenticeYear } from "@/lib/worker-apprentice";
import { isWeekdayIso } from "@/lib/scheduler-utils";
import { normalizeWorkerStateRegion } from "@/lib/worker-state-region";
/**
 * Exact MYOB payroll category labels for ACT exports.
 * Do not change casing, spaces, or punctuation.
 */
export const ACT_MYOB_CATEGORIES = {
  baseHourly: "Base Hourly",
  overtime15: "Overtime (1.5x)",
  overtime20: "Overtime (2x)",
  publicHoliday: "Public Holiday",
  productivity: "Productivity",
  travel: "Travel",
  travelApprenticeS1: "Travel Allow Apprentice - S1",
  travelApprenticeS2: "Travel Allow Apprentice - S2",
  travelApprenticeS3: "Travel Allow Apprentice - S3",
  travelApprenticeS4: "Travel Allow Apprentice - S4",
  rdoTaken: "RDO Taken",
  annualLeavePay: "Annual Leave Pay",
  annualLeaveLoading: "Annual Leave Loading",
  personalLeavePay: "Personal Leave Pay",
  mealAllowance: "meal allowance",
  leadingHand: "Leading Hand 6-10",
  leaveWithoutPay: "Leave Without Pay",
} as const;

/** Ordinary hours shown on the MYOB report (8h day concept → 7.6 reported). */
export const ACT_REPORT_ORDINARY_HOURS = 7.6;
/** First OT band starts after this many worked hours Mon–Fri. */
export const ACT_BASE_THRESHOLD_HOURS = 8;
/** Double-time starts after this many worked hours Mon–Fri. */
export const ACT_DOUBLE_TIME_THRESHOLD_HOURS = 10;
export const ACT_MEAL_THRESHOLD_HOURS = 10;
export const ACT_LEAVE_DAY_HOURS = 8;
export const ACT_LEAVE_REPORT_HOURS = 7.6;
/** Conceptual weekly RDO accrual (not exported as a line). */
export const ACT_WEEKLY_RDO_ACCRUAL_HOURS = 0.4;
export const ACT_WEEKLY_TOTAL_HOURS = 38;

export function isActWorkerState(state: string | null | undefined): boolean {
  return normalizeWorkerStateRegion(state) === "ACT";
}

export function isActPayRuleName(name: string | null | undefined): boolean {
  const normalized = String(name ?? "").trim().toUpperCase();
  if (!normalized) return false;
  return (
    normalized.startsWith("ACT") ||
    /(^|[^A-Z])ACT([^A-Z]|$)/.test(normalized)
  );
}

export function isActTimesheetJurisdiction(input: {
  workerState?: string | null;
  payRuleName?: string | null;
}): boolean {
  return isActWorkerState(input.workerState) || isActPayRuleName(input.payRuleName);
}

export function isActPublicHolidayDate(isoDate: string): boolean {
  const day = isoDate.slice(0, 10);
  return PUBLIC_HOLIDAYS_2026.some(
    (row) =>
      row.date === day &&
      row.day_type === "public_holiday" &&
      row.state === "ACT"
  );
}

export function isActWeekendOrHoliday(isoDate: string): boolean {
  return !isWeekdayIso(isoDate) || isActPublicHolidayDate(isoDate);
}

export function roundActUnits(value: number): number {
  return Math.round(value * 10) / 10;
}

export type ActWorkHourSplit = {
  /** Hours that count toward Base before report capping (≤ 8 Mon–Fri). */
  baseWorked: number;
  /** Base hours as shown on MYOB report (≤ 7.6). */
  baseReport: number;
  overtime15: number;
  overtime20: number;
  productivity: number;
};

/**
 * Mon–Fri: first 8 → base (report-capped 7.6), next 2 → OT 1.5x, after 10 → OT 2x.
 * Weekend / ACT public holiday: all hours → OT 2x.
 * Productivity always equals total worked hours.
 */
export function calculateActWorkHours(
  totalHours: number,
  weekendOrHoliday: boolean
): ActWorkHourSplit {
  const hours = Number.isFinite(totalHours) ? Math.max(0, totalHours) : 0;
  if (hours <= 0) {
    return { baseWorked: 0, baseReport: 0, overtime15: 0, overtime20: 0, productivity: 0 };
  }

  if (weekendOrHoliday) {
    return {
      baseWorked: 0,
      baseReport: 0,
      overtime15: 0,
      overtime20: roundActUnits(hours),
      productivity: roundActUnits(hours),
    };
  }

  const baseWorked = roundActUnits(Math.min(hours, ACT_BASE_THRESHOLD_HOURS));
  const baseReport = roundActUnits(Math.min(baseWorked, ACT_REPORT_ORDINARY_HOURS));
  const overtime15 = roundActUnits(
    Math.min(
      Math.max(0, hours - ACT_BASE_THRESHOLD_HOURS),
      ACT_DOUBLE_TIME_THRESHOLD_HOURS - ACT_BASE_THRESHOLD_HOURS
    )
  );
  const overtime20 = roundActUnits(
    Math.max(0, hours - ACT_DOUBLE_TIME_THRESHOLD_HOURS)
  );

  return {
    baseWorked,
    baseReport,
    overtime15,
    overtime20,
    productivity: roundActUnits(hours),
  };
}

export function capActLeaveReportHours(hours: number): number {
  const safe = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  return roundActUnits(Math.min(safe, ACT_LEAVE_REPORT_HOURS));
}

/** Tech / Tech Day tasks skip apprentice stage travel. */
export function isActTechTask(taskOrTrade: string | null | undefined): boolean {
  const normalized = String(taskOrTrade ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  return normalized === "tech" || normalized === "tech day";
}

export function resolveActApprenticeTravelCategory(
  apprenticeYear: unknown
): string | null {
  const year = normalizeApprenticeYear(apprenticeYear);
  if (year == null) return null;
  const map: Record<ApprenticeYear, string> = {
    1: ACT_MYOB_CATEGORIES.travelApprenticeS1,
    2: ACT_MYOB_CATEGORIES.travelApprenticeS2,
    3: ACT_MYOB_CATEGORIES.travelApprenticeS3,
    4: ACT_MYOB_CATEGORIES.travelApprenticeS4,
  };
  return map[year];
}

/**
 * Daily travel eligibility for ACT.
 * Non-apprentices → Travel; apprentices → S1–S4 by year.
 * Eligible on worked days and RDO days.
 * Excluded for company vehicle, non-RDO leave, and Tech/Tech Day (apprentices).
 */
export function resolveActTravelCategory(input: {
  isApprentice?: boolean;
  apprenticeYear?: unknown;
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
  workerTrade?: string | null;
}): string | null {
  if (input.hasCompanyVehicle) return null;

  const isLeaveDay = input.isLeaveDay ?? input.isLeaveOrRdoDay ?? false;
  const isRdoDay = input.isRdoDay ?? false;
  // Worked days and RDO are eligible; any other leave is not.
  if (isLeaveDay && !isRdoDay) return null;

  if (input.isApprentice) {
    if (isActTechTask(input.workerTrade)) return null;
    return resolveActApprenticeTravelCategory(input.apprenticeYear);
  }

  return ACT_MYOB_CATEGORIES.travel;
}

/**
 * Map leave labels to exact ACT MYOB categories.
 * Sick / personal / carers → Personal Leave Pay.
 */
export function mapActLeaveTypeToPayrollCategory(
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
    return ACT_MYOB_CATEGORIES.personalLeavePay;
  }

  if (normalized.includes("public")) {
    return ACT_MYOB_CATEGORIES.publicHoliday;
  }
  if (
    normalized.includes("without pay") ||
    normalized.includes("unpaid") ||
    normalized === "lwop"
  ) {
    return ACT_MYOB_CATEGORIES.leaveWithoutPay;
  }
  if (normalized.includes("rdo")) {
    return ACT_MYOB_CATEGORIES.rdoTaken;
  }
  if (
    normalized === "annual" ||
    normalized === "annual leave" ||
    normalized === "annual leave pay" ||
    normalized === "leave" ||
    (normalized.includes("annual") && !normalized.includes("loading"))
  ) {
    return ACT_MYOB_CATEGORIES.annualLeavePay;
  }

  return ACT_MYOB_CATEGORIES.personalLeavePay;
}

export function isActLeaveOrRdoCategory(category: string | null | undefined): boolean {
  const value = String(category ?? "").trim();
  return (
    value === ACT_MYOB_CATEGORIES.annualLeavePay ||
    value === ACT_MYOB_CATEGORIES.annualLeaveLoading ||
    value === ACT_MYOB_CATEGORIES.personalLeavePay ||
    value === ACT_MYOB_CATEGORIES.publicHoliday ||
    value === ACT_MYOB_CATEGORIES.rdoTaken ||
    value === ACT_MYOB_CATEGORIES.leaveWithoutPay
  );
}

/** Monday (UTC-safe local parse) ISO date for week keying. */
export function actWeekStartIso(isoDate: string): string {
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

export type ActLeadingHandWeekInput = {
  workerId: string;
  workerName: string;
  workerFirstName?: string | null;
  workerLastName?: string | null;
  workDate: string;
  isLeaveDay: boolean;
  hasWorkHours: boolean;
  isLeadingHand: boolean;
  job?: string | null;
  jobName?: string | null;
};

/**
 * Leading Hand 6-10: 1 unit per worker-week when they worked at least one day
 * and do not have a full week of leave-only days in the exported set.
 */
export function buildActWeeklyLeadingHandRows(
  days: ActLeadingHandWeekInput[]
): Array<{
  workerId: string;
  weekStart: string;
  employeeFirstName: string;
  employeeLastName: string;
  job: string;
  jobName: string;
  date: string;
}> {
  type WeekBucket = {
    workerId: string;
    weekStart: string;
    employeeFirstName: string;
    employeeLastName: string;
    job: string;
    jobName: string;
    date: string;
    isLeadingHand: boolean;
    hasWorkDay: boolean;
    leaveDays: number;
    totalDays: number;
  };

  const buckets = new Map<string, WeekBucket>();

  for (const day of days) {
    if (!day.isLeadingHand) continue;

    const weekStart = actWeekStartIso(day.workDate);
    const key = `${day.workerId}::${weekStart}`;
    const dayJob = String(day.job ?? "").trim();
    const dayJobName = String(day.jobName ?? "").trim();
    const workDate = String(day.workDate ?? "").trim().slice(0, 10);
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        workerId: day.workerId,
        weekStart,
        employeeFirstName: String(day.workerFirstName ?? "").trim(),
        employeeLastName:
          String(day.workerLastName ?? "").trim() ||
          String(day.workerName ?? "").trim(),
        job: dayJob,
        jobName: dayJobName,
        date: day.hasWorkHours && workDate ? workDate : weekStart,
        isLeadingHand: true,
        hasWorkDay: day.hasWorkHours,
        leaveDays: day.isLeaveDay ? 1 : 0,
        totalDays: 1,
      });
      continue;
    }

    existing.hasWorkDay = existing.hasWorkDay || day.hasWorkHours;
    existing.leaveDays += day.isLeaveDay ? 1 : 0;
    existing.totalDays += 1;
    if (dayJob && (!existing.job || existing.job === existing.jobName)) {
      existing.job = dayJob;
    }
    if (dayJobName && !existing.jobName) {
      existing.jobName = dayJobName;
    }
    if (day.hasWorkHours && workDate && workDate >= existing.date) {
      existing.date = workDate;
      if (dayJob) existing.job = dayJob;
      if (dayJobName) existing.jobName = dayJobName;
    }
  }

  const rows: Array<{
    workerId: string;
    weekStart: string;
    employeeFirstName: string;
    employeeLastName: string;
    job: string;
    jobName: string;
    date: string;
  }> = [];

  for (const bucket of buckets.values()) {
    const fullWeekLeave =
      bucket.totalDays > 0 &&
      bucket.leaveDays === bucket.totalDays &&
      !bucket.hasWorkDay;
    if (fullWeekLeave || !bucket.hasWorkDay) continue;
    rows.push({
      workerId: bucket.workerId,
      weekStart: bucket.weekStart,
      employeeFirstName: bucket.employeeFirstName,
      employeeLastName: bucket.employeeLastName,
      job: bucket.job,
      jobName: bucket.jobName,
      date: bucket.date,
    });
  }

  return rows;
}
