import { isLeaveTimesheet } from "./calculateTimesheetPay";
import { leaveTypeDisplayBadge, normalizeLeaveTypeLabel } from "./leave-type-calendar";
import { isWaTimesheetJurisdiction, WA_LEAVE_DAY_HOURS } from "@/lib/payroll/rules/wa";
import {
  ACT_LEAVE_DAY_HOURS,
  isActTimesheetJurisdiction,
} from "@/lib/payroll/rules/act";
import {
  NSW_LEAVE_DAY_HOURS,
  isNswTimesheetJurisdiction,
} from "@/lib/payroll/rules/nsw";
import { isWeekdayIso } from "./scheduler-utils";
import { addHoursToTime } from "./timesheet-utils";
import type { WorkerTimesheet } from "./supabase";

export const WEEKEND_LEAVE_TIMESHEET_MESSAGE =
  "Leave cannot be entered on Saturday or Sunday. Weekend timesheets are for hours worked on site.";

export const LEAVE_TIMESHEET_START = "06:30";
export const LEAVE_TIMESHEET_FINISH = "14:30";
export const LEAVE_TIMESHEET_WEEKDAY_HOURS = 8;

/** Pay-rule ordinary day. Never a 24-hour calendar span. */
export function resolveStandardDailyOrdinaryHours(options?: {
  workerState?: string | null;
  payRuleName?: string | null;
}): number {
  const scope = options ?? {};
  if (isWaTimesheetJurisdiction(scope)) return WA_LEAVE_DAY_HOURS;
  if (isActTimesheetJurisdiction(scope)) return ACT_LEAVE_DAY_HOURS;
  if (isNswTimesheetJurisdiction(scope)) return NSW_LEAVE_DAY_HOURS;
  return LEAVE_TIMESHEET_WEEKDAY_HOURS;
}

export function clampLeaveDayHours(hours: number, cap: number): number {
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  const safeCap =
    Number.isFinite(cap) && cap > 0 && cap < 24 ? cap : LEAVE_TIMESHEET_WEEKDAY_HOURS;
  return Math.round(Math.min(hours, safeCap) * 100) / 100;
}

/** Logged hours on one timesheet row. Prefers the stored total over a clock span. */
export function loggedTimesheetHours(row: {
  daily_total_hours?: number | null;
  total_hours?: number | null;
  work_hours?: number | null;
}): number {
  for (const raw of [row.daily_total_hours, row.total_hours, row.work_hours]) {
    const hours = Number(raw);
    if (Number.isFinite(hours) && hours > 0) {
      return Math.round(hours * 100) / 100;
    }
  }
  return 0;
}

const TIMESHEET_DATE_COLUMN_ALIASES = ["date", "timesheet_date", "shift_date"] as const;

/**
 * Timesheet rows are stored on worker_timesheets.work_date.
 * There is no timesheets.date column — drop that alias before every write.
 */
export function sanitizeWorkerTimesheetWrite(
  row: Record<string, unknown>
): Record<string, unknown> {
  const next = { ...row };
  const alias = TIMESHEET_DATE_COLUMN_ALIASES.map((key) => next[key]).find(
    (value) => typeof value === "string" && value.trim()
  );
  if ((next.work_date == null || next.work_date === "") && typeof alias === "string") {
    next.work_date = alias.trim();
  }
  for (const key of TIMESHEET_DATE_COLUMN_ALIASES) delete next[key];
  delete next.is_full_day;
  delete next.effective_days_deducted;
  return next;
}

/** Hours of leave still available after work already logged that day. */
export function remainingLeaveHours(
  standardDailyCap: number,
  existingHours: number
): number {
  const cap =
    Number.isFinite(standardDailyCap) && standardDailyCap > 0 && standardDailyCap < 24
      ? standardDailyCap
      : LEAVE_TIMESHEET_WEEKDAY_HOURS;
  const existing = Number.isFinite(existingHours) ? Math.max(0, existingHours) : 0;
  return Math.max(0, Math.round((cap - existing) * 100) / 100);
}

/**
 * NSW / ACT Leave Without Pay stays a zero-hour row.
 * WA Leave Without Pay uses the 7.6 ordinary day (see resolveLeaveTimesheetDaySpec).
 */
export function isZeroHourLeaveType(
  leaveType?: string | null,
  options?: { workerState?: string | null; payRuleName?: string | null }
): boolean {
  if (normalizeLeaveTypeLabel(leaveType) !== "Leave without pay") return false;
  return !isWaTimesheetJurisdiction(options ?? {});
}

export interface LeaveTimesheetDaySpec {
  totalHours: number;
  workHours: number;
  startTime: string;
  finishTime: string;
  activities: Array<{
    id: string;
    start_time: string;
    end_time: string;
    startTime: string;
    endTime: string;
    label: string;
    hours: number;
    durationMode: "partial";
    duration_mode: "partial";
    category: string;
  }>;
}

function isDailyCappedLeaveType(leaveType: string): boolean {
  return (
    leaveType === "Annual Leave" ||
    leaveType === "Leave" ||
    leaveType === "Sick Leave" ||
    leaveType === "Personal Leave" ||
    leaveType === "Carers Leave" ||
    leaveType === "RDO" ||
    leaveType === "Public Holiday" ||
    leaveType === "Picnic Day"
  );
}

/** Resolve hours and clock times for one calendar day in an approved leave range. */
export function resolveLeaveTimesheetDaySpec(
  leaveType: string | null | undefined,
  dayIso: string,
  options?: {
    workerState?: string | null;
    payRuleName?: string | null;
    /** Partial-day top-up. Still capped at the pay-rule ordinary day. */
    hoursOverride?: number | null;
  }
): LeaveTimesheetDaySpec {
  const label = normalizeLeaveTypeLabel(leaveType);
  const cap = resolveStandardDailyOrdinaryHours(options);

  if (!isWeekdayIso(dayIso)) {
    return buildLeaveDaySpec(label, 0, "00:00", "00:00");
  }

  // WA only: weekday Leave Without Pay is 7.6, or the remaining top-up after work.
  // NSW and ACT stay at 0 hours.
  if (label === "Leave without pay") {
    if (!isWaTimesheetJurisdiction(options ?? {})) {
      return buildLeaveDaySpec(label, 0, "00:00", "00:00");
    }
    const requested =
      options?.hoursOverride != null && Number.isFinite(options.hoursOverride)
        ? options.hoursOverride
        : cap;
    const hours = clampLeaveDayHours(requested, cap);
    if (hours <= 0) {
      return buildLeaveDaySpec(label, 0, "00:00", "00:00");
    }
    return buildLeaveDaySpec(
      label,
      hours,
      LEAVE_TIMESHEET_START,
      addHoursToTime(LEAVE_TIMESHEET_START, hours)
    );
  }

  if (!isDailyCappedLeaveType(label)) {
    return buildLeaveDaySpec(label, 0, "00:00", "00:00");
  }

  const requested =
    options?.hoursOverride != null && Number.isFinite(options.hoursOverride)
      ? options.hoursOverride
      : cap;
  const hours = clampLeaveDayHours(requested, cap);
  if (hours <= 0) {
    return buildLeaveDaySpec(label, 0, "00:00", "00:00");
  }

  return buildLeaveDaySpec(
    label,
    hours,
    LEAVE_TIMESHEET_START,
    addHoursToTime(LEAVE_TIMESHEET_START, hours)
  );
}

function leaveActivityCategory(label: string): string {
  const normalized = label.trim().toLowerCase();
  if (normalized.includes("sick")) return "sick_leave";
  if (normalized.includes("personal")) return "personal_leave";
  if (normalized.includes("carer")) return "carers_leave";
  if (normalized.includes("without pay") || normalized === "lwop") return "leave_without_pay";
  if (normalized.includes("rdo")) return "rdo";
  if (normalized.includes("picnic") || normalized.includes("public holiday")) {
    return "public_holiday";
  }
  if (normalized.includes("annual") || normalized === "leave") return "annual_leave";
  return "annual_leave";
}

function buildLeaveDaySpec(
  label: string,
  hours: number,
  startTime: string,
  finishTime: string
): LeaveTimesheetDaySpec {
  return {
    totalHours: hours,
    workHours: hours,
    startTime,
    finishTime,
    activities: [
      {
        id: "leave-auto",
        start_time: startTime,
        end_time: finishTime,
        startTime,
        endTime: finishTime,
        label,
        hours,
        category: leaveActivityCategory(label),
        durationMode: "partial",
        duration_mode: "partial",
      },
    ],
  };
}

export function extractLeaveTypeFromTimesheet(
  timesheet: WorkerTimesheet & {
    leave_request_leave_type?: string | null;
  }
): string | null {
  if (!isLeaveTimesheet(timesheet)) return null;

  // Prefer leave_requests.leave_type joined/enriched via leave_request_id.
  // Never read a leave_type column from worker_timesheets (it does not exist).
  const joinedLeaveType = String(timesheet.leave_request_leave_type ?? "").trim();
  if (joinedLeaveType) {
    return normalizeLeaveTypeLabel(joinedLeaveType);
  }

  const notes = String(timesheet.notes ?? "").trim();
  if (notes) {
    const prefix = notes.split(" - ")[0]?.trim();
    if (prefix) return normalizeLeaveTypeLabel(prefix);
  }

  const activities = timesheet.activities ?? [];
  for (const activity of activities) {
    const label = String(activity.label ?? "").trim();
    if (label && label.toUpperCase() !== "WORKING ON SITE") {
      return normalizeLeaveTypeLabel(label);
    }
  }

  return "Annual Leave";
}

export function formatLeaveTimesheetHoursLabel(hours: number): string {
  const safe = Number.isFinite(hours) ? hours : 0;
  const formatted = Number.isInteger(safe) ? `${safe}.0` : safe.toFixed(1);
  return `${formatted} hrs`;
}

export interface LeaveTimesheetDisplay {
  label: string;
  badgeClass: string;
  leaveType: string;
  hours: number;
}

export function resolveLeaveTimesheetDisplay(
  timesheet: WorkerTimesheet
): LeaveTimesheetDisplay | null {
  const leaveType = extractLeaveTypeFromTimesheet(timesheet);
  if (!leaveType) return null;

  const hours = Number(timesheet.daily_total_hours ?? timesheet.total_hours ?? 0);
  const badge = leaveTypeDisplayBadge(leaveType);

  return {
    leaveType,
    hours: Number.isFinite(hours) ? hours : 0,
    badgeClass: badge.badgeClass,
    label: `${leaveType} (${formatLeaveTimesheetHoursLabel(hours)})`,
  };
}
