import type { SupabaseClient } from "@supabase/supabase-js";
import { parseMissingColumnFromError } from "@/lib/form-payload-utils";
import { formatDateOnly } from "@/lib/scheduler-utils";

/** Business date for a revocation. Strictly later leave is removed; this day stays. */
export function revokeCutoffDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Sydney",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function dateKey(value: unknown): string {
  return formatDateOnly(value == null ? "" : String(value));
}

function isMissingSchemaError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("does not exist") ||
    lower.includes("could not find") ||
    lower.includes("schema cache")
  );
}

function isLeaveOnlyActivities(raw: unknown): boolean {
  if (!Array.isArray(raw) || raw.length === 0) return false;
  return raw.every((item) => {
    if (!item || typeof item !== "object") return false;
    const category = String((item as Record<string, unknown>).category ?? "")
      .trim()
      .toLowerCase();
    return category.length > 0 && category !== "work" && category !== "wfh";
  });
}

function isPrepopulatedLeaveTimesheet(row: Record<string, unknown>): boolean {
  if (String(row.leave_request_id ?? "").trim()) return true;
  if (String(row.notes ?? "").toLowerCase().includes("auto-generated")) return true;
  return isLeaveOnlyActivities(row.activities);
}

function isPrepopulatedMirror(row: Record<string, unknown>): boolean {
  return String(row.work_description ?? "").toLowerCase().includes("auto-generated");
}

async function writePatch(
  admin: SupabaseClient,
  table: string,
  id: string,
  payload: Record<string, unknown>
): Promise<string | null> {
  let current = { ...payload };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { error } = await admin.from(table).update(current).eq("id", id);
    if (!error) return null;
    const missing = parseMissingColumnFromError(error.message);
    if (!missing || !(missing in current)) return error.message;
    const next = { ...current };
    delete next[missing];
    current = next;
  }
  return `Failed to update ${table}.`;
}

async function deleteByIds(
  admin: SupabaseClient,
  table: string,
  ids: string[],
  emptyMessage: string
): Promise<string | null> {
  if (ids.length === 0) return null;
  const removed = await admin.from(table).delete().in("id", ids).select("id");
  if (removed.error) {
    if (isMissingSchemaError(removed.error.message)) return null;
    return removed.error.message;
  }
  if ((removed.data ?? []).length < 1) return emptyMessage;
  return null;
}

/**
 * Removes leave that starts after the revoke date.
 * A span that includes the revoke date is shortened to that date so payroll history stays.
 */
export async function deleteFuturePrepopulatedLeave(
  admin: SupabaseClient,
  workerId: string,
  revokeDate: string
): Promise<string | null> {
  const cutoff = dateKey(revokeDate);
  if (!cutoff) return "Revoke date is required.";

  const timesheets = await admin
    .from("worker_timesheets")
    .select("*")
    .eq("worker_id", workerId)
    .gt("work_date", cutoff);
  if (timesheets.error) return timesheets.error.message;

  const timesheetIds = ((timesheets.data ?? []) as Record<string, unknown>[])
    .filter((row) => dateKey(row.work_date) > cutoff)
    .filter(isPrepopulatedLeaveTimesheet)
    .map((row) => String(row.id ?? ""))
    .filter(Boolean);
  const timesheetError = await deleteByIds(
    admin,
    "worker_timesheets",
    timesheetIds,
    "Future leave timesheets were not deleted."
  );
  if (timesheetError) return timesheetError;

  const mirror = await admin
    .from("timesheets")
    .select("*")
    .eq("worker_id", workerId)
    .gt("work_date", cutoff);
  if (!mirror.error) {
    const mirrorIds = ((mirror.data ?? []) as Record<string, unknown>[])
      .filter((row) => dateKey(row.work_date) > cutoff)
      .filter(isPrepopulatedMirror)
      .map((row) => String(row.id ?? ""))
      .filter(Boolean);
    const mirrorError = await deleteByIds(
      admin,
      "timesheets",
      mirrorIds,
      "Future leave timesheet copies were not deleted."
    );
    if (mirrorError) return mirrorError;
  } else if (!isMissingSchemaError(mirror.error.message)) {
    return mirror.error.message;
  }

  const calendar = await admin
    .from("worker_calendar_events")
    .select("*")
    .eq("worker_id", workerId)
    .gt("end_date", cutoff);
  if (calendar.error) {
    if (!isMissingSchemaError(calendar.error.message)) return calendar.error.message;
  } else {
    for (const row of (calendar.data ?? []) as Record<string, unknown>[]) {
      const start = dateKey(row.start_date);
      const end = dateKey(row.end_date) || start;
      const id = String(row.id ?? "");
      if (!id || !end || end <= cutoff) continue;
      if (!start || start > cutoff) {
        const error = await deleteByIds(
          admin,
          "worker_calendar_events",
          [id],
          "A future calendar entry was not deleted."
        );
        if (error) return error;
      } else {
        const error = await writePatch(admin, "worker_calendar_events", id, {
          end_date: cutoff,
        });
        if (error) return error;
      }
    }
  }

  const requests = await admin.from("leave_requests").select("*").eq("worker_id", workerId);
  if (requests.error) return requests.error.message;

  for (const row of (requests.data ?? []) as Record<string, unknown>[]) {
    const start = dateKey(row.start_date ?? row.first_date);
    const end = dateKey(row.end_date ?? row.last_date) || start;
    const id = String(row.id ?? "");
    if (!id || !start || !end || end <= cutoff) continue;
    if (start > cutoff) {
      const error = await deleteByIds(
        admin,
        "leave_requests",
        [id],
        "A future leave request was not deleted."
      );
      if (error) return error;
    } else {
      const error = await writePatch(admin, "leave_requests", id, {
        end_date: cutoff,
        last_date: cutoff,
        updated_at: new Date().toISOString(),
      });
      if (error) return error;
    }
  }

  return null;
}
