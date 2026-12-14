import { isLeaveTimesheet } from "@/lib/calculateTimesheetPay";
import type { WorkerTimesheet } from "@/lib/supabase";
import { hasWorkLineItems, isLeaveLineCategory, resolveLineCategory } from "@/lib/timesheet-line-items";
import { normalizeTimesheetStatus, toTimesheetDateKey } from "@/lib/timesheet-utils";

/** Leave under a full ordinary day (WA 7.6 / NSW 7.2) can sit beside a worked row. */
const FULL_DAY_LEAVE_HOURS = 7;

export type WorkerTimesheetDayRole = "worked" | "full_leave" | "half_leave";

export function timesheetDayHours(row: Pick<WorkerTimesheet, "daily_total_hours" | "total_hours" | "work_hours">): number {
  const hours = Number(row.daily_total_hours ?? row.total_hours ?? row.work_hours ?? 0);
  return Number.isFinite(hours) ? Math.max(0, hours) : 0;
}

export function isWorkedTimesheetRow(row: WorkerTimesheet): boolean {
  if (hasWorkLineItems(row.activities ?? [])) return true;
  return !isLeaveTimesheet(row);
}

export function isFullDayLeaveTimesheet(row: WorkerTimesheet): boolean {
  if (isWorkedTimesheetRow(row) || !isLeaveTimesheet(row)) return false;
  const hours = timesheetDayHours(row);
  if (hours >= FULL_DAY_LEAVE_HOURS || hours <= 0) return true;
  return (row.activities ?? []).some((slot) => {
    if (!isLeaveLineCategory(resolveLineCategory(slot))) return false;
    return slot.durationMode === "full_day" && timesheetDayHours(row) >= FULL_DAY_LEAVE_HOURS;
  });
}

export function isHalfDayLeaveTimesheet(row: WorkerTimesheet): boolean {
  return !isWorkedTimesheetRow(row) && isLeaveTimesheet(row) && !isFullDayLeaveTimesheet(row);
}

export function timesheetDayRole(row: WorkerTimesheet): WorkerTimesheetDayRole {
  if (isWorkedTimesheetRow(row)) return "worked";
  if (isFullDayLeaveTimesheet(row)) return "full_leave";
  return "half_leave";
}

/** A new worked timesheet is blocked when that day already has work or a full-day leave row. */
export function blocksNewWorkedTimesheet(rows: WorkerTimesheet[]): boolean {
  return rows.some((row) => isWorkedTimesheetRow(row) || isFullDayLeaveTimesheet(row));
}

export function sameDayTimesheets(
  rows: WorkerTimesheet[],
  workDate: string
): WorkerTimesheet[] {
  const target = toTimesheetDateKey(workDate);
  if (!target) return [];
  return rows.filter((row) => toTimesheetDateKey(row.work_date) === target);
}

export function workerTimesheetStatusLine(input: {
  status?: string | null;
  is_draft?: boolean | null;
  enteredByAdmin?: boolean;
}): string {
  const draft = input.is_draft || normalizeTimesheetStatus(input.status) === "draft";
  const status = normalizeTimesheetStatus(input.status);
  const label = draft
    ? "Draft"
    : status === "approved"
      ? "Approved"
      : status === "rejected"
        ? "Rejected"
        : "Submitted";
  return input.enteredByAdmin ? `${label} · Entered by Accounts/Admin` : label;
}

export function preferredTimesheetToEdit(rows: WorkerTimesheet[]): WorkerTimesheet | null {
  return (
    rows.find((row) => isWorkedTimesheetRow(row)) ??
    rows.find((row) => isFullDayLeaveTimesheet(row)) ??
    rows[0] ??
    null
  );
}
