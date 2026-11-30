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

export const LEAVE_TIMESHEET_START = "06:30";
export const LEAVE_TIMESHEET_FINISH = "14:30";
export const LEAVE_TIMESHEET_WEEKDAY_HOURS = 8;

/** Leave types that always generate 0.0-hour pending timesheet rows (non-ACT/NSW). */
export function isZeroHourLeaveType(leaveType?: string | null): boolean {
  const normalized = normalizeLeaveTypeLabel(leaveType);
  return normalized === "Sick Leave" || normalized === "Leave without pay";
}

function isPaidPersonalLeaveType(leaveType?: string | null): boolean {
  const normalized = normalizeLeaveTypeLabel(leaveType);
  return (
    normalized === "Sick Leave" ||
    normalized === "Personal Leave" ||
    normalized === "Carers Leave"
  );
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
    label: string;
  }>;
}

/** Resolve hours and clock times for one calendar day in an approved leave range. */
export function resolveLeaveTimesheetDaySpec(
  leaveType: string | null | undefined,
  dayIso: string,
  options?: { workerState?: string | null; payRuleName?: string | null }
): LeaveTimesheetDaySpec {
  const label = normalizeLeaveTypeLabel(leaveType);
  const waLeave = isWaTimesheetJurisdiction({
    workerState: options?.workerState,
    payRuleName: options?.payRuleName,
  });
  const actLeave = isActTimesheetJurisdiction({
    workerState: options?.workerState,
    payRuleName: options?.payRuleName,
  });
  const nswLeave = isNswTimesheetJurisdiction({
    workerState: options?.workerState,
    payRuleName: options?.payRuleName,
  });

  // ACT/NSW: sick/personal/carers generate full 8h leave timesheets (report caps).
  // Other states: sick / LWOP remain zero-hour rows.
  if (label === "Leave without pay") {
    return buildLeaveDaySpec(label, 0, "00:00", "00:00");
  }
  if (!actLeave && !nswLeave && isZeroHourLeaveType(label)) {
    return buildLeaveDaySpec(label, 0, "00:00", "00:00");
  }

  if (isWeekdayIso(dayIso)) {
    const hours = waLeave
      ? WA_LEAVE_DAY_HOURS
      : actLeave
        ? ACT_LEAVE_DAY_HOURS
        : nswLeave
          ? NSW_LEAVE_DAY_HOURS
          : LEAVE_TIMESHEET_WEEKDAY_HOURS;
    const finishTime =
      waLeave || actLeave || nswLeave
        ? addHoursToTime(LEAVE_TIMESHEET_START, hours)
        : LEAVE_TIMESHEET_FINISH;
    return buildLeaveDaySpec(label, hours, LEAVE_TIMESHEET_START, finishTime);
  }

  // Keep ACT/NSW paid personal leave generators explicit for weekends → 0.
  if ((actLeave || nswLeave) && isPaidPersonalLeaveType(label)) {
    return buildLeaveDaySpec(label, 0, "00:00", "00:00");
  }

  return buildLeaveDaySpec(label, 0, "00:00", "00:00");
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
        label,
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
