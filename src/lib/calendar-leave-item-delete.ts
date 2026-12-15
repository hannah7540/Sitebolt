import type { SupabaseClient } from "@supabase/supabase-js";
import { parseMissingColumnFromError } from "@/lib/form-payload-utils";
import { isLeaveTimesheet } from "@/lib/calculateTimesheetPay";
import { resolveLineCategory } from "@/lib/timesheet-line-items";
import { addDaysToIsoDate, toTimesheetDateKey, type TimesheetActivitySlot } from "@/lib/timesheet-utils";
import { formatDateOnly, isWeekendIso } from "@/lib/scheduler-utils";
import type { WorkerTimesheet } from "@/lib/supabase";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface DeleteCalendarLeaveItemInput {
  workerId: string;
  workDate: string;
  eventId?: string | null;
  leaveRequestId?: string | null;
  leaveType?: string | null;
  displayCode?: string | null;
  leaveKind?: string | null;
}

export interface DeleteCalendarLeaveItemResult {
  error: string | null;
  deletedLeaveRequestId: string | null;
  updatedLeaveRequest: { id: string; startDate: string; endDate: string } | null;
  splitLeaveRequest: { id: string; startDate: string; endDate: string } | null;
}

function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID_RE.test(value));
}

function dateKey(value: unknown): string {
  return formatDateOnly(value == null ? "" : String(value));
}

function weekdayCount(startDate: string, endDate: string): number {
  let count = 0;
  let cursor = startDate;
  while (cursor && cursor <= endDate && count < 400) {
    if (!isWeekendIso(cursor)) count += 1;
    cursor = addDaysToIsoDate(cursor, 1);
  }
  return count;
}

function activitySlots(raw: unknown): TimesheetActivitySlot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const category = row.category ?? row.leaveType ?? row.leave_type;
      return {
        id: String(row.id ?? "slot"),
        startTime: String(row.startTime ?? row.start_time ?? ""),
        endTime: String(row.endTime ?? row.end_time ?? ""),
        label: String(row.label ?? ""),
        category: typeof category === "string" ? category : undefined,
        hours: row.hours != null ? Number(row.hours) : undefined,
      } as TimesheetActivitySlot;
    })
    .filter((slot): slot is TimesheetActivitySlot => slot !== null);
}

function rowHasWorkActivity(raw: unknown): boolean {
  return activitySlots(raw).some((slot) => resolveLineCategory(slot) === "work");
}

function mirrorDescriptionMatchesLeave(description: string, leaveType: string): boolean {
  const text = description.trim().toLowerCase();
  const needle = leaveType.trim().toLowerCase();
  if (!text || !needle) return false;
  if (!text.includes("auto-generated from") && !text.startsWith(needle)) return false;
  return textMatchesLeaveType(text, needle);
}

function textMatchesLeaveType(text: string, leaveType: string): boolean {
  const haystack = text.trim().toLowerCase();
  const needle = leaveType.trim().toLowerCase();
  if (!haystack || !needle) return false;
  if (haystack.includes(needle)) return true;
  if (needle === "rdo" || needle === "flexi rdo") return /\brdo\b/.test(haystack);
  if (needle === "public holiday" || needle === "picnic day") {
    return haystack.includes("public holiday") || haystack.includes("picnic");
  }
  return false;
}

async function writeWithColumnFallback(
  run: (
    payload: Record<string, unknown>
  ) => PromiseLike<{ error: { message: string } | null }>,
  payload: Record<string, unknown>
): Promise<string | null> {
  let next = { ...payload };
  let lastError: string | null = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { error } = await run(next);
    if (!error) return null;
    lastError = error.message;
    const missing = parseMissingColumnFromError(error.message);
    if (!missing || !(missing in next)) return lastError;
    delete next[missing];
    next = { ...next };
  }
  return lastError;
}

function leaveRequestDatePatch(
  startDate: string,
  endDate: string
): Record<string, unknown> {
  const days = weekdayCount(startDate, endDate);
  return {
    start_date: startDate,
    end_date: endDate,
    first_date: startDate,
    last_date: endDate,
    number_of_days: days,
    days,
    duration_days: days,
    updated_at: new Date().toISOString(),
  };
}

function eventCoversDate(row: Record<string, unknown>, workDate: string): boolean {
  const start = dateKey(row.start_date);
  const end = dateKey(row.end_date) || start;
  return Boolean(start) && start <= workDate && end >= workDate;
}

function eventMatchesItem(
  row: Record<string, unknown>,
  input: DeleteCalendarLeaveItemInput
): boolean {
  if (!eventCoversDate(row, input.workDate)) return false;
  if (input.leaveRequestId && String(row.leave_request_id ?? "") === input.leaveRequestId) {
    return true;
  }
  if (isUuid(input.eventId) && String(row.id ?? "") === input.eventId) return true;
  if (input.leaveRequestId || isUuid(input.eventId)) return false;
  if (String(row.leave_request_id ?? "").trim()) return false;

  const notes = String(row.notes ?? "");
  const display = String(row.display_code ?? "");
  const displayMatches = Boolean(
    input.displayCode &&
      display.trim().toUpperCase() === input.displayCode.trim().toUpperCase()
  );
  return (
    textMatchesLeaveType(notes, input.leaveType ?? "") ||
    displayMatches ||
    displayCodeMatchesLeaveKind(display, input.leaveKind)
  );
}

/** Live worker_calendar_events has display_code, not leave_kind. */
const DISPLAY_CODES_FOR_LEAVE_KIND: Record<string, string[]> = {
  sick: ["SICK"],
  personal: ["PL"],
  carers: ["CL"],
  leave_without_pay: ["LWOP"],
  public_holiday: ["PH"],
  picnic_day: ["PICNIC", "PICNIC DAY", "PD"],
  flexi_rdo: ["F-RDO", "FRDO", "F RDO"],
  rdo: ["RDO"],
  holiday_pending: ["L"],
  holiday_approved: ["L"],
};

function displayCodeMatchesLeaveKind(
  displayCode: string,
  leaveKind: string | null | undefined
): boolean {
  const kind = leaveKind?.trim().toLowerCase() ?? "";
  const codes = DISPLAY_CODES_FOR_LEAVE_KIND[kind];
  if (!codes) return false;
  return codes.includes(displayCode.trim().toUpperCase());
}

function timesheetMatchesItem(
  row: Record<string, unknown>,
  input: DeleteCalendarLeaveItemInput
): boolean {
  if (rowHasWorkActivity(row.activities)) return false;
  const linkedId = String(row.leave_request_id ?? "").trim();
  if (input.leaveRequestId && linkedId === input.leaveRequestId) return true;
  if (linkedId && linkedId !== input.leaveRequestId) return false;

  const notes = String(row.notes ?? "");
  const slots = activitySlots(row.activities);
  const probe = {
    id: String(row.id ?? ""),
    worker_id: input.workerId,
    work_date: input.workDate,
    project_id: null,
    project_name: null,
    start_time: "06:30",
    finish_time: "14:30",
    break_minutes: 0,
    total_hours: Number(row.total_hours ?? 0) || 0,
    notes: notes || null,
    status: "approved",
    leave_request_id: linkedId || null,
    activities: slots,
  } as WorkerTimesheet;

  if (!isLeaveTimesheet(probe)) return false;
  return textMatchesLeaveType(
    `${notes} ${slots.map((slot) => slot.label).join(" ")}`,
    input.leaveType ?? ""
  );
}

async function loadOverlappingRows(
  admin: SupabaseClient,
  table: string,
  workerId: string,
  workDate: string,
  columns: string
): Promise<{ rows: Record<string, unknown>[]; error: string | null }> {
  const nextDay = addDaysToIsoDate(workDate, 1);
  const ranged = await admin
    .from(table)
    .select(columns)
    .eq("worker_id", workerId)
    .lte("start_date", workDate)
    .gte("end_date", workDate);

  if (ranged.error) return { rows: [], error: ranged.error.message };
  return { rows: (ranged.data ?? []) as unknown as Record<string, unknown>[], error: null };
}

async function adjustSpanRow(
  admin: SupabaseClient,
  table: string,
  row: Record<string, unknown>,
  workDate: string,
  tailLeaveRequestId: string | null
): Promise<string | null> {
  const id = String(row.id ?? "");
  const start = dateKey(row.start_date);
  const end = dateKey(row.end_date) || start;
  if (!id || !start) return null;

  if (start === workDate && end === workDate) {
    const { error } = await admin.from(table).delete().eq("id", id);
    return error?.message ?? null;
  }

  if (start === workDate && end > workDate) {
    return writeWithColumnFallback(
      (payload) => admin.from(table).update(payload).eq("id", id),
      { start_date: addDaysToIsoDate(workDate, 1), updated_at: new Date().toISOString() }
    );
  }

  if (end === workDate && start < workDate) {
    return writeWithColumnFallback(
      (payload) => admin.from(table).update(payload).eq("id", id),
      { end_date: addDaysToIsoDate(workDate, -1), updated_at: new Date().toISOString() }
    );
  }

  const dayBefore = addDaysToIsoDate(workDate, -1);
  const dayAfter = addDaysToIsoDate(workDate, 1);
  const trimmed = await writeWithColumnFallback(
    (payload) => admin.from(table).update(payload).eq("id", id),
    { end_date: dayBefore, updated_at: new Date().toISOString() }
  );
  if (trimmed) return trimmed;

  const copy: Record<string, unknown> = { ...row };
  delete copy.id;
  delete copy.created_at;
  delete copy.leave_kind;
  copy.start_date = dayAfter;
  copy.end_date = end;
  copy.updated_at = new Date().toISOString();
  if (tailLeaveRequestId) copy.leave_request_id = tailLeaveRequestId;
  return writeWithColumnFallback(
    (payload) => admin.from(table).insert(payload),
    copy
  );
}

export async function deleteCalendarLeaveItem(
  admin: SupabaseClient,
  input: DeleteCalendarLeaveItemInput
): Promise<DeleteCalendarLeaveItemResult> {
  const workDate = toTimesheetDateKey(input.workDate);
  const workerId = input.workerId.trim();
  if (!workDate || !isUuid(workerId)) {
    return {
      error: "A worker and date are required.",
      deletedLeaveRequestId: null,
      updatedLeaveRequest: null,
      splitLeaveRequest: null,
    };
  }

  const leaveRequestId = isUuid(input.leaveRequestId) ? input.leaveRequestId : null;
  const requestLookup = leaveRequestId
    ? await admin.from("leave_requests").select("*").eq("id", leaveRequestId).maybeSingle()
    : null;
  if (requestLookup?.error) {
    return {
      error: requestLookup.error.message,
      deletedLeaveRequestId: null,
      updatedLeaveRequest: null,
      splitLeaveRequest: null,
    };
  }

  const request = (requestLookup?.data ?? null) as Record<string, unknown> | null;
  if (request && String(request.worker_id ?? "") !== workerId) {
    return {
      error: "That leave entry does not belong to this worker.",
      deletedLeaveRequestId: null,
      updatedLeaveRequest: null,
      splitLeaveRequest: null,
    };
  }

  const requestStart = request
    ? dateKey(request.start_date ?? request.first_date)
    : "";
  const requestEnd = request ? dateKey(request.end_date ?? request.last_date) : "";
  let deletedLeaveRequestId: string | null = null;
  let updatedLeaveRequest: DeleteCalendarLeaveItemResult["updatedLeaveRequest"] = null;
  let splitLeaveRequest: DeleteCalendarLeaveItemResult["splitLeaveRequest"] = null;
  let tailRequestId: string | null = null;

  if (request && requestStart && requestEnd && requestStart <= workDate && requestEnd >= workDate) {
    if (requestStart === workDate && requestEnd === workDate) {
      deletedLeaveRequestId = leaveRequestId;
    } else if (requestStart === workDate) {
      const nextStart = addDaysToIsoDate(workDate, 1);
      const error = await writeWithColumnFallback(
        (payload) => admin.from("leave_requests").update(payload).eq("id", leaveRequestId),
        leaveRequestDatePatch(nextStart, requestEnd)
      );
      if (error) {
        return {
          error,
          deletedLeaveRequestId: null,
          updatedLeaveRequest: null,
          splitLeaveRequest: null,
        };
      }
      updatedLeaveRequest = { id: leaveRequestId!, startDate: nextStart, endDate: requestEnd };
    } else if (requestEnd === workDate) {
      const nextEnd = addDaysToIsoDate(workDate, -1);
      const error = await writeWithColumnFallback(
        (payload) => admin.from("leave_requests").update(payload).eq("id", leaveRequestId),
        leaveRequestDatePatch(requestStart, nextEnd)
      );
      if (error) {
        return {
          error,
          deletedLeaveRequestId: null,
          updatedLeaveRequest: null,
          splitLeaveRequest: null,
        };
      }
      updatedLeaveRequest = { id: leaveRequestId!, startDate: requestStart, endDate: nextEnd };
    } else {
      const dayBefore = addDaysToIsoDate(workDate, -1);
      const dayAfter = addDaysToIsoDate(workDate, 1);
      const headError = await writeWithColumnFallback(
        (payload) => admin.from("leave_requests").update(payload).eq("id", leaveRequestId),
        leaveRequestDatePatch(requestStart, dayBefore)
      );
      if (headError) {
        return {
          error: headError,
          deletedLeaveRequestId: null,
          updatedLeaveRequest: null,
          splitLeaveRequest: null,
        };
      }
      const copy: Record<string, unknown> = { ...request };
      delete copy.id;
      delete copy.created_at;
      Object.assign(copy, leaveRequestDatePatch(dayAfter, requestEnd));
      let insertedId: string | null = null;
      let insertPayload = copy;
      let insertError: string | null = null;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const inserted = await admin
          .from("leave_requests")
          .insert(insertPayload)
          .select("id")
          .maybeSingle();
        if (!inserted.error && inserted.data?.id) {
          insertedId = String(inserted.data.id);
          insertError = null;
          break;
        }
        insertError = inserted.error?.message ?? "Failed to split the leave request.";
        const missing = inserted.error
          ? parseMissingColumnFromError(inserted.error.message)
          : null;
        if (!missing || !(missing in insertPayload)) break;
        const next = { ...insertPayload };
        delete next[missing];
        insertPayload = next;
      }
      if (!insertedId) {
        return {
          error: insertError,
          deletedLeaveRequestId: null,
          updatedLeaveRequest: null,
          splitLeaveRequest: null,
        };
      }
      tailRequestId = insertedId;
      updatedLeaveRequest = { id: leaveRequestId!, startDate: requestStart, endDate: dayBefore };
      splitLeaveRequest = { id: insertedId, startDate: dayAfter, endDate: requestEnd };

      await admin
        .from("worker_timesheets")
        .update({ leave_request_id: insertedId, updated_at: new Date().toISOString() })
        .eq("worker_id", workerId)
        .eq("leave_request_id", leaveRequestId)
        .gt("work_date", workDate);
    }
  }

  const calendar = await loadOverlappingRows(
    admin,
    "worker_calendar_events",
    workerId,
    workDate,
    "id, worker_id, worker_name, project_id, project_name, event_type, start_date, end_date, notes, trade, display_code, bg_color, text_color, leave_status, leave_request_id, created_at"
  );
  if (calendar.error) {
    return {
      error: calendar.error,
      deletedLeaveRequestId: null,
      updatedLeaveRequest: null,
      splitLeaveRequest: null,
    };
  }

  for (const row of calendar.rows.filter((item) => eventMatchesItem(item, { ...input, workDate, leaveRequestId }))) {
    const error = await adjustSpanRow(admin, "worker_calendar_events", row, workDate, tailRequestId);
    if (error) {
      return {
        error,
        deletedLeaveRequestId: null,
        updatedLeaveRequest,
        splitLeaveRequest,
      };
    }
  }

  if (tailRequestId && leaveRequestId) {
    await admin
      .from("worker_calendar_events")
      .update({ leave_request_id: tailRequestId })
      .eq("worker_id", workerId)
      .eq("leave_request_id", leaveRequestId)
      .gt("start_date", workDate);
  }

  const schedule = await loadOverlappingRows(
    admin,
    "worker_schedule",
    workerId,
    workDate,
    "id, worker_id, start_date, end_date, schedule_kind, leave_request_id, role_on_site, project_id, project_name"
  );
  if (!schedule.error) {
    for (const row of schedule.rows) {
      if (String(row.schedule_kind ?? "").toLowerCase() !== "leave") continue;
      const linked = String(row.leave_request_id ?? "");
      const role = String(row.role_on_site ?? "");
      const matches = leaveRequestId
        ? linked === leaveRequestId
        : !linked && textMatchesLeaveType(role, input.leaveType ?? "");
      if (!matches || !eventCoversDate(row, workDate)) continue;
      const error = await adjustSpanRow(admin, "worker_schedule", row, workDate, tailRequestId);
      if (error) {
        return {
          error,
          deletedLeaveRequestId: null,
          updatedLeaveRequest,
          splitLeaveRequest,
        };
      }
    }
  }

  const nextDay = addDaysToIsoDate(workDate, 1);
  const timesheetLookup = await admin
    .from("worker_timesheets")
    .select("id, worker_id, work_date, leave_request_id, notes, activities, total_hours, status")
    .eq("worker_id", workerId)
    .gte("work_date", workDate)
    .lt("work_date", nextDay);
  if (timesheetLookup.error) {
    return {
      error: timesheetLookup.error.message,
      deletedLeaveRequestId: null,
      updatedLeaveRequest,
      splitLeaveRequest,
    };
  }

  const timesheetIds = ((timesheetLookup.data ?? []) as Record<string, unknown>[])
    .filter((row) => toTimesheetDateKey(String(row.work_date ?? "")) === workDate)
    .filter((row) => timesheetMatchesItem(row, { ...input, workDate, leaveRequestId }))
    .map((row) => String(row.id))
    .filter(Boolean);

  if (timesheetIds.length > 0) {
    const removed = await admin.from("worker_timesheets").delete().in("id", timesheetIds);
    if (removed.error) {
      return {
        error: removed.error.message,
        deletedLeaveRequestId: null,
        updatedLeaveRequest,
        splitLeaveRequest,
      };
    }
  }

  const mirrorLookup = await admin
    .from("timesheets")
    .select("id, worker_id, work_date, work_description")
    .eq("worker_id", workerId)
    .gte("work_date", workDate)
    .lt("work_date", nextDay);
  if (!mirrorLookup.error) {
    const mirrorIds = ((mirrorLookup.data ?? []) as Record<string, unknown>[])
      .filter((row) => toTimesheetDateKey(String(row.work_date ?? "")) === workDate)
      .filter((row) =>
        mirrorDescriptionMatchesLeave(
          String(row.work_description ?? ""),
          input.leaveType ?? ""
        )
      )
      .map((row) => String(row.id))
      .filter(Boolean);
    if (mirrorIds.length > 0) {
      await admin.from("timesheets").delete().in("id", mirrorIds);
    }
  }

  if (deletedLeaveRequestId) {
    const removed = await admin.from("leave_requests").delete().eq("id", deletedLeaveRequestId);
    if (removed.error) {
      return {
        error: removed.error.message,
        deletedLeaveRequestId: null,
        updatedLeaveRequest,
        splitLeaveRequest,
      };
    }
  }

  return {
    error: null,
    deletedLeaveRequestId,
    updatedLeaveRequest,
    splitLeaveRequest,
  };
}
