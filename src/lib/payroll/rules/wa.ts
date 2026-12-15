import { PUBLIC_HOLIDAYS_2026 } from "@/lib/company-calendar-2026";
import { isWeekdayIso } from "@/lib/scheduler-utils";
import { normalizeWorkerStateRegion } from "@/lib/worker-state-region";

/** Exact MYOB payroll category labels for WA exports. */
export const WA_MYOB_CATEGORIES = {
  baseHourly: "Base Hourly",
  rdoAccrual: "RDO Accrual",
  overtime: "Overtime 1.5",
  leadingHand: "Leading Hand Allowance",
  rdoTaken: "RDO Taken",
  annualLeavePay: "Annual Leave Pay",
  publicHoliday: "Public Holiday",
  leaveWithoutPay: "Leave Without Pay",
  personalLeavePay: "Personal Leave Pay",
  annualLeaveLoading: "Annual Leave Loading",
} as const;

export const WA_ORDINARY_HOURS = 7.6;
export const WA_RDO_ACCRUAL_HOURS = 0.4;
export const WA_OVERTIME_THRESHOLD_HOURS = 8;
export const WA_LEAVE_DAY_HOURS = 7.6;
export const WA_ANNUAL_LEAVE_LOADING_UNITS = 17.5;

export const WA_BREAK_REQUIRED_MESSAGE =
  "Break is required for shifts over 4.5 hours";

export function isWaWorkerState(state: string | null | undefined): boolean {
  return normalizeWorkerStateRegion(state) === "WA";
}

export function isWaPayRuleName(name: string | null | undefined): boolean {
  const normalized = String(name ?? "").trim().toUpperCase();
  if (!normalized) return false;
  return (
    normalized.startsWith("WA") ||
    /(^|[^A-Z])WA([^A-Z]|$)/.test(normalized) ||
    normalized.includes("WESTERN AUSTRALIA")
  );
}

export function isWaTimesheetJurisdiction(input: {
  workerState?: string | null;
  payRuleName?: string | null;
}): boolean {
  return isWaWorkerState(input.workerState) || isWaPayRuleName(input.payRuleName);
}

export function isWaPublicHolidayDate(isoDate: string): boolean {
  const day = isoDate.slice(0, 10);
  return PUBLIC_HOLIDAYS_2026.some(
    (row) =>
      row.date === day &&
      row.day_type === "public_holiday" &&
      row.state === "WA"
  );
}

export function isWaWeekendOrHoliday(isoDate: string): boolean {
  return !isWeekdayIso(isoDate) || isWaPublicHolidayDate(isoDate);
}

export function isLeadingHandTagName(name: string | null | undefined): boolean {
  return /leading\s*hand/i.test(String(name ?? "").trim());
}

export function isLeadingHandWorker(input: {
  worker_is_leading_hand?: boolean;
  worker_tags?: string[] | null;
  worker_trade?: string | null;
}): boolean {
  if (input.worker_is_leading_hand) return true;
  if ((input.worker_tags ?? []).some((tag) => isLeadingHandTagName(tag))) {
    return true;
  }
  return isLeadingHandTagName(input.worker_trade);
}

export function roundWaUnits(value: number): number {
  return Math.round(value * 10) / 10;
}

export type WaWorkHourSplit = {
  baseHourly: number;
  rdoAccrual: number;
  overtime15: number;
};

export type WaSplitBaseHourly = {
  /** First Base Hourly line: ordinary hours before the break (≤ 7.6). */
  basePreBreak: number;
  /** Second Base Hourly line: remaining ordinary hours after the break. */
  basePostBreak: number;
  rdoAccrual: number;
  overtime15: number;
};

/**
 * Weekday net hours (shift minus unpaid break):
 * Base Hourly is the first 7.6. The band from 7.6 to 8.0 is withheld for
 * MYOB RDO accrual and is not exported. Overtime 1.5 starts only after 8.0.
 * Weekend/PH: all hours Overtime 1.5.
 */
export function calculateWaWorkHours(
  totalHours: number,
  weekendOrHoliday: boolean
): WaWorkHourSplit {
  const hours = Number.isFinite(totalHours) ? Math.max(0, totalHours) : 0;
  if (hours <= 0) {
    return { baseHourly: 0, rdoAccrual: 0, overtime15: 0 };
  }

  if (weekendOrHoliday) {
    return {
      baseHourly: 0,
      rdoAccrual: 0,
      overtime15: roundWaUnits(hours),
    };
  }

  const baseHourly = roundWaUnits(Math.min(hours, WA_ORDINARY_HOURS));
  const overtime15 = roundWaUnits(
    Math.max(0, hours - WA_OVERTIME_THRESHOLD_HOURS)
  );
  const rdoAccrual = roundWaUnits(
    Math.max(
      0,
      Math.min(hours, WA_OVERTIME_THRESHOLD_HOURS) - WA_ORDINARY_HOURS
    )
  );

  return { baseHourly, rdoAccrual, overtime15 };
}

/**
 * Split the WA Base Hourly bucket (max 7.6) into pre-break and post-break lines.
 * Overtime / RDO remain based on total net worked hours.
 */
export function calculateWaSplitBaseHourly(input: {
  netWorkHours: number;
  preBreakWorkHours: number;
  weekendOrHoliday: boolean;
}): WaSplitBaseHourly {
  const split = calculateWaWorkHours(
    input.netWorkHours,
    input.weekendOrHoliday
  );

  if (split.baseHourly <= 0) {
    return {
      basePreBreak: 0,
      basePostBreak: 0,
      rdoAccrual: split.rdoAccrual,
      overtime15: split.overtime15,
    };
  }

  const preBreakRaw = Number.isFinite(input.preBreakWorkHours)
    ? Math.max(0, input.preBreakWorkHours)
    : 0;
  const basePreBreak = roundWaUnits(
    Math.min(preBreakRaw, split.baseHourly)
  );
  const basePostBreak = roundWaUnits(
    Math.max(0, split.baseHourly - basePreBreak)
  );

  return {
    basePreBreak,
    basePostBreak,
    rdoAccrual: split.rdoAccrual,
    overtime15: split.overtime15,
  };
}

export function capWaLeaveHours(hours: number): number {
  const safe = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  return roundWaUnits(Math.min(safe, WA_LEAVE_DAY_HOURS));
}

export function isWaLeaveWithoutPayLabel(value: string | null | undefined): boolean {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (!normalized) return false;
  return (
    normalized === "lwop" ||
    normalized.includes("without pay") ||
    normalized.includes("unpaid")
  );
}

/**
 * WA report hours for Leave Without Pay.
 * A saved partial top-up is kept. A stored 0 (legacy row) reports as a full 7.6 day.
 */
export function resolveWaLeaveWithoutPayReportHours(storedHours: number): number {
  const safe = Number.isFinite(storedHours) ? storedHours : 0;
  if (safe <= 0) return WA_LEAVE_DAY_HOURS;
  return capWaLeaveHours(safe);
}

/**
 * Map a leave_type / payroll label to the exact WA MYOB export category.
 * Sick / personal / carers → "Personal Leave Pay" (never Annual Leave / Loading).
 * Annual is matched only for clear annual leave values — not as a catch-all.
 */
export function mapWaLeaveTypeToPayrollCategory(
  leaveType?: string | null
): string {
  const normalized = String(leaveType ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

  // Sick / personal / carers must map EXACTLY to Personal Leave Pay.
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
    return WA_MYOB_CATEGORIES.personalLeavePay;
  }

  if (normalized.includes("public")) {
    return WA_MYOB_CATEGORIES.publicHoliday;
  }
  if (
    normalized.includes("without pay") ||
    normalized.includes("unpaid") ||
    normalized === "lwop"
  ) {
    return WA_MYOB_CATEGORIES.leaveWithoutPay;
  }
  if (normalized.includes("rdo")) {
    return WA_MYOB_CATEGORIES.rdoTaken;
  }

  // Strict annual isolation — only clear annual values (not unknown / sick).
  if (
    normalized === "annual" ||
    normalized === "annual leave" ||
    normalized === "annual leave pay" ||
    normalized === "leave" ||
    (normalized.includes("annual") && !normalized.includes("loading"))
  ) {
    return WA_MYOB_CATEGORIES.annualLeavePay;
  }

  // Unknown leave labels: do not invent Annual Leave Pay / Loading.
  return WA_MYOB_CATEGORIES.personalLeavePay;
}
