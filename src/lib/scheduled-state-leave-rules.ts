import type { CalendarLeaveKind } from "@/lib/calendar-event-styles";
import { getLeaveTypeOption } from "@/lib/calendar-event-styles";
import {
  toLeaveRequestDbLeaveType,
  type LeaveRequestDbLeaveType,
} from "@/lib/leave-requests";
import { formatDateOnly } from "@/lib/scheduler-utils";
import { isSupabaseConfigured, supabase, type Worker } from "@/lib/supabase";
import { isSupabaseMissingColumnError } from "@/lib/supabase-errors";
import {
  filterRowsByOrganisation,
  resolveActiveOrganisationId,
  withOrganisationScope,
} from "@/lib/tenant-scope";
import {
  normalizeWorkerStateRegion,
  type WorkerStateRegion,
} from "@/lib/worker-state-region";
import { getWorkerDisplayName } from "@/lib/worker-utils";

export const SCHEDULED_STATE_LEAVE_RULES_TABLE = "scheduled_state_leave_rules";

export type ScheduledLeaveStateFilter =
  | "ALL"
  | WorkerStateRegion;

export interface ScheduledStateLeaveRule {
  id: string;
  organisation_id: string | null;
  leave_kind: CalendarLeaveKind;
  leave_type: LeaveRequestDbLeaveType;
  start_date: string;
  end_date: string;
  state: ScheduledLeaveStateFilter;
  notes: string | null;
  apply_to_future_workers: boolean;
  created_at?: string;
}

export interface ScheduledStateLeaveRuleInput {
  leaveKind: CalendarLeaveKind;
  leaveType?: string | null;
  startDate: string;
  endDate: string;
  state?: string | null;
  notes?: string | null;
  applyToFutureWorkers?: boolean;
}

function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Sydney",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function normalizeScheduledLeaveState(
  value?: string | null
): ScheduledLeaveStateFilter {
  const trimmed = String(value ?? "ALL").trim().toUpperCase();
  if (!trimmed || trimmed === "ALL" || trimmed === "NATIONAL") return "ALL";
  if (trimmed === "NZW" || trimmed === "NEW ZEALAND") return "NZ";
  return normalizeWorkerStateRegion(trimmed) ?? "ALL";
}

/**
 * Map Add Other Leave dropdown kinds → exact leave_requests.leave_type CHECK
 * literals (leave_requests_leave_type_check). Values must match migration 209.
 */
export function mapLeaveKindToDbLeaveType(
  leaveKind: CalendarLeaveKind
): LeaveRequestDbLeaveType {
  switch (leaveKind) {
    case "sick":
      return "Sick Leave";
    case "personal":
      return "Personal Leave";
    case "carers":
      return "Carers Leave";
    case "public_holiday":
      return "Public Holiday";
    case "picnic_day":
      return "Picnic Day";
    case "rdo":
      return "RDO";
    case "flexi_rdo":
      return "Flexi RDO";
    case "leave_without_pay":
      return "Leave without pay";
    case "holiday_approved":
    case "holiday_pending":
      // UI label is "Annual Leave / Holiday" — DB CHECK wants "Annual Leave".
      return "Annual Leave";
    case "other":
      // CHECK also allows legacy "Leave"; insert path uses title-case Annual Leave.
      return "Annual Leave";
    default:
      return toLeaveRequestDbLeaveType(
        getLeaveTypeOption(leaveKind).label
      );
  }
}

function normalizeRuleRow(row: Record<string, unknown>): ScheduledStateLeaveRule {
  const leaveKind = String(row.leave_kind ?? "public_holiday").trim() as CalendarLeaveKind;
  return {
    id: String(row.id ?? ""),
    organisation_id: row.organisation_id ? String(row.organisation_id) : null,
    leave_kind: leaveKind,
    leave_type: toLeaveRequestDbLeaveType(
      (row.leave_type as string | null | undefined) ??
        mapLeaveKindToDbLeaveType(leaveKind)
    ),
    start_date: formatDateOnly(row.start_date as string),
    end_date: formatDateOnly(row.end_date as string),
    state: normalizeScheduledLeaveState(row.state as string | null),
    notes: row.notes ? String(row.notes) : null,
    apply_to_future_workers: row.apply_to_future_workers !== false,
    created_at: row.created_at ? String(row.created_at) : undefined,
  };
}

export function scheduledLeaveRuleAppliesToWorker(
  rule: Pick<ScheduledStateLeaveRule, "state">,
  workerState?: string | null
): boolean {
  const ruleState = normalizeScheduledLeaveState(rule.state);
  if (ruleState === "ALL") return true;
  const normalizedWorker = normalizeScheduledLeaveState(workerState);
  if (normalizedWorker === "ALL") return true;
  return ruleState === normalizedWorker;
}

/** Effective worker start: creation date (no dedicated start_date on workers). */
export function resolveWorkerEffectiveStartDate(
  worker: Pick<Worker, "created_at"> & { start_date?: string | null }
): string {
  const explicit = formatDateOnly(
    (worker as { start_date?: string | null }).start_date ?? null
  );
  if (explicit) return explicit;
  const created = worker.created_at ? formatDateOnly(worker.created_at) : "";
  return created || todayIso();
}

function isMissingRelationError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("does not exist") ||
    lower.includes("schema cache") ||
    lower.includes("could not find the table") ||
    /relation .* does not exist/i.test(message)
  );
}

export async function upsertScheduledStateLeaveRule(
  input: ScheduledStateLeaveRuleInput
): Promise<{ error: string | null; rule: ScheduledStateLeaveRule | null }> {
  if (!isSupabaseConfigured()) {
    return { error: "Supabase is not configured.", rule: null };
  }

  const startDate = formatDateOnly(input.startDate);
  const endDate = formatDateOnly(input.endDate);
  if (!startDate || !endDate || endDate < startDate) {
    return { error: "Start date must be on or before end date.", rule: null };
  }

  const leaveType = toLeaveRequestDbLeaveType(
    input.leaveType ?? mapLeaveKindToDbLeaveType(input.leaveKind)
  );
  const state = normalizeScheduledLeaveState(input.state);
  const orgId = resolveActiveOrganisationId();
  const payload = {
    organisation_id: orgId,
    leave_kind: input.leaveKind,
    leave_type: leaveType,
    start_date: startDate,
    end_date: endDate,
    state,
    notes: String(input.notes ?? "").trim() || null,
    apply_to_future_workers: input.applyToFutureWorkers !== false,
  };

  let lookup = supabase
    .from(SCHEDULED_STATE_LEAVE_RULES_TABLE)
    .select("*")
    .eq("leave_type", leaveType)
    .eq("start_date", startDate)
    .eq("end_date", endDate)
    .eq("state", state)
    .eq("apply_to_future_workers", true)
    .limit(1);

  lookup = withOrganisationScope(lookup, orgId);
  const existing = await lookup.maybeSingle();

  if (existing.error) {
    if (isMissingRelationError(existing.error.message)) {
      return {
        error: existing.error.message,
        rule: null,
      };
    }
    // Org-scope / column issues — continue to insert attempt.
    console.warn(
      "[scheduled-leave-rules] lookup warning:",
      existing.error.message
    );
  }

  if (existing.data?.id) {
    const { data: updated, error: updateError } = await supabase
      .from(SCHEDULED_STATE_LEAVE_RULES_TABLE)
      .update({
        leave_kind: input.leaveKind,
        notes: payload.notes,
        apply_to_future_workers: true,
      })
      .eq("id", existing.data.id)
      .select("*")
      .maybeSingle();

    if (updateError) {
      return { error: updateError.message, rule: null };
    }
    return {
      error: null,
      rule: updated
        ? normalizeRuleRow(updated as Record<string, unknown>)
        : normalizeRuleRow(existing.data as Record<string, unknown>),
    };
  }

  const { data: inserted, error: insertError } = await supabase
    .from(SCHEDULED_STATE_LEAVE_RULES_TABLE)
    .insert([payload])
    .select("*")
    .maybeSingle();

  if (insertError) {
    if (isSupabaseMissingColumnError(insertError)) {
      return {
        error: `scheduled_state_leave_rules schema missing column: ${insertError.message}`,
        rule: null,
      };
    }
    // Duplicate race — treat as success.
    if (/duplicate|unique|already exists/i.test(insertError.message)) {
      return { error: null, rule: null };
    }
    return { error: insertError.message, rule: null };
  }

  return {
    error: null,
    rule: inserted
      ? normalizeRuleRow(inserted as Record<string, unknown>)
      : null,
  };
}

export async function fetchUpcomingScheduledStateLeaveRules(options?: {
  fromDate?: string;
}): Promise<ScheduledStateLeaveRule[]> {
  if (!isSupabaseConfigured()) return [];

  const fromDate = formatDateOnly(options?.fromDate ?? todayIso()) || todayIso();
  const orgId = resolveActiveOrganisationId();

  let query = supabase
    .from(SCHEDULED_STATE_LEAVE_RULES_TABLE)
    .select("*")
    .eq("apply_to_future_workers", true)
    .gte("end_date", fromDate)
    .order("start_date", { ascending: true });

  query = withOrganisationScope(query, orgId);

  const { data, error } = await query;
  if (error) {
    if (!isSupabaseMissingColumnError(error) && !/does not exist|schema cache/i.test(error.message)) {
      console.warn("[scheduled-leave-rules] fetch failed:", error.message);
    }
    return [];
  }

  return filterRowsByOrganisation(data ?? [], orgId).map((row) =>
    normalizeRuleRow(row as Record<string, unknown>)
  );
}

/**
 * Assign matching upcoming scheduled leave rules to a worker (idempotent).
 * Uses the same approved-leave + 8h timesheet pipeline as bulk Add Other Leave.
 */
export async function applyScheduledStateLeaveRulesToWorker(
  worker: Worker
): Promise<{ assigned: number; timesheets: number; error: string | null }> {
  if (!isSupabaseConfigured() || !worker?.id) {
    return { assigned: 0, timesheets: 0, error: null };
  }

  const today = todayIso();
  const workerStart = resolveWorkerEffectiveStartDate(worker);
  const rules = await fetchUpcomingScheduledStateLeaveRules({ fromDate: today });
  const matching = rules.filter((rule) => {
    if (!scheduledLeaveRuleAppliesToWorker(rule, worker.state)) return false;
    // Worker must be added on or before the leave start (holiday date).
    return workerStart <= rule.start_date;
  });

  if (matching.length === 0) {
    return { assigned: 0, timesheets: 0, error: null };
  }

  const { assignBulkApprovedLeave } = await import("./bulk-approved-leave");
  let assigned = 0;
  let timesheets = 0;

  for (const rule of matching) {
    const applyFrom = rule.start_date < today ? today : rule.start_date;
    if (applyFrom > rule.end_date) continue;

    try {
      const result = await assignBulkApprovedLeave({
        startDate: applyFrom,
        endDate: rule.end_date,
        leaveKind: rule.leave_kind,
        workers: [worker],
        notes:
          rule.notes ||
          `${rule.leave_type} - Auto-assigned from scheduled state leave rule`,
        applyToFutureWorkers: false,
      });
      if (result.error) {
        console.warn(
          `[scheduled-leave-rules] assign skipped for ${rule.id}:`,
          result.error
        );
        continue;
      }
      assigned += result.created;
      timesheets += result.timesheetsCreated ?? 0;
    } catch (cause) {
      console.warn(`[scheduled-leave-rules] assign failed for ${rule.id}:`, cause);
    }
  }

  return { assigned, timesheets, error: null };
}

export function describeScheduledLeaveRuleWorkerLabel(worker: Worker): string {
  return getWorkerDisplayName(worker);
}
