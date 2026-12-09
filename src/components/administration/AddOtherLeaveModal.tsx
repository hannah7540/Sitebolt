"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import type { Worker } from "@/lib/supabase";
import {
  LEAVE_TYPE_OPTIONS,
  type CalendarLeaveKind,
} from "@/lib/calendar-event-styles";
import { assignBulkApprovedLeaveAction } from "@/app/actions/bulk-approved-leave";
import type {
  BulkApprovedLeaveInput,
  BulkApprovedLeaveResult,
} from "@/lib/bulk-approved-leave";
import {
  normalizeScheduledLeaveState,
  type ScheduledLeaveStateFilter,
} from "@/lib/scheduled-state-leave-rules";
import { normalizeWorkerStateRegion } from "@/lib/worker-state-region";
import { getWorkerDisplayName } from "@/lib/worker-utils";
import {
  calendarModalOverlayClass,
  modalClass,
  inputClass,
  labelClass,
} from "@/lib/ui-classes";

const STATE_FILTER_OPTIONS: Array<{ value: ScheduledLeaveStateFilter; label: string }> = [
  { value: "ALL", label: "All States" },
  { value: "NSW", label: "NSW" },
  { value: "ACT", label: "ACT" },
  { value: "WA", label: "WA" },
  { value: "NZ", label: "NZ" },
];

function isHolidayLeaveKind(kind: CalendarLeaveKind): boolean {
  return kind === "public_holiday" || kind === "picnic_day" || kind === "rdo";
}

function workerMatchesStateFilter(
  worker: Worker,
  stateFilter: ScheduledLeaveStateFilter
): boolean {
  if (stateFilter === "ALL") return true;
  const workerState = normalizeWorkerStateRegion(worker.state);
  if (!workerState) return true;
  return workerState === stateFilter;
}

interface AddOtherLeaveModalProps {
  workers: Worker[];
  onClose: () => void;
  onSaved: () => void;
  onSubmit?: (input: BulkApprovedLeaveInput) => Promise<BulkApprovedLeaveResult>;
}

export default function AddOtherLeaveModal({
  workers,
  onClose,
  onSaved,
  onSubmit,
}: AddOtherLeaveModalProps) {
  const today = new Date().toISOString().slice(0, 10);

  const [leaveKind, setLeaveKind] = useState<CalendarLeaveKind>("sick");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [stateFilter, setStateFilter] = useState<ScheduledLeaveStateFilter>("ALL");
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [tradeFilter, setTradeFilter] = useState("");
  const [notes, setNotes] = useState("");
  const [applyToFutureWorkers, setApplyToFutureWorkers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Default "Apply to future workers" ON for public holiday / RDO (state & all-state).
  useEffect(() => {
    setApplyToFutureWorkers(isHolidayLeaveKind(leaveKind));
  }, [leaveKind]);

  const sortedWorkers = useMemo(
    () =>
      [...workers].sort((left, right) =>
        getWorkerDisplayName(left).localeCompare(getWorkerDisplayName(right))
      ),
    [workers]
  );

  const tradeOptions = useMemo(() => {
    const trades = new Set<string>();
    for (const worker of sortedWorkers) {
      const trade = worker.trade?.trim();
      if (trade) trades.add(trade);
    }
    return [...trades].sort();
  }, [sortedWorkers]);

  const filteredWorkers = useMemo(() => {
    let list = sortedWorkers.filter((worker) =>
      workerMatchesStateFilter(worker, stateFilter)
    );
    if (tradeFilter) {
      list = list.filter((worker) => worker.trade?.trim() === tradeFilter);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((worker) => {
        const name = getWorkerDisplayName(worker).toLowerCase();
        const trade = (worker.trade ?? "").toLowerCase();
        const state = (worker.state ?? "").toLowerCase();
        return (
          name.includes(q) ||
          trade.includes(q) ||
          state.includes(q) ||
          worker.email.toLowerCase().includes(q)
        );
      });
    }
    return list;
  }, [sortedWorkers, stateFilter, tradeFilter, searchQuery]);

  const filteredSelectedCount = useMemo(
    () => filteredWorkers.filter((worker) => selectedWorkerIds.has(worker.id)).length,
    [filteredWorkers, selectedWorkerIds]
  );

  const allFilteredSelected =
    filteredWorkers.length > 0 && filteredSelectedCount === filteredWorkers.length;

  const toggleWorker = (workerId: string) => {
    setSelectedWorkerIds((prev) => {
      const next = new Set(prev);
      if (next.has(workerId)) next.delete(workerId);
      else next.add(workerId);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedWorkerIds((prev) => {
      const next = new Set(prev);
      for (const worker of filteredWorkers) next.add(worker.id);
      return next;
    });
  };

  const deselectAllFiltered = () => {
    setSelectedWorkerIds((prev) => {
      const next = new Set(prev);
      for (const worker of filteredWorkers) next.delete(worker.id);
      return next;
    });
  };

  const handleSubmit = async () => {
    setError(null);
    if (startDate > endDate) {
      setError("End date must be on or after start date.");
      return;
    }

    const selectedWorkers = sortedWorkers.filter((worker) =>
      selectedWorkerIds.has(worker.id)
    );
    if (selectedWorkers.length === 0) {
      setError("Select at least one worker.");
      return;
    }

    setSaving(true);
    try {
      const payload: BulkApprovedLeaveInput = {
        startDate,
        endDate,
        leaveKind,
        workers: selectedWorkers,
        notes,
        stateFilter: normalizeScheduledLeaveState(stateFilter),
        applyToFutureWorkers,
      };
      const result = onSubmit
        ? await onSubmit(payload)
        : await assignBulkApprovedLeaveAction(payload);

      if (result.error && !(result.created > 0)) {
        setError(result.error);
        return;
      }

      if (!(result.created > 0) && !(result.timesheetsCreated > 0)) {
        setError(
          result.error ||
            result.warning ||
            "Nothing was saved. No leave or timesheet rows were created."
        );
        return;
      }

      try {
        onSaved();
      } catch (refreshError) {
        console.warn("[AddOtherLeave] calendar refresh failed:", refreshError);
      }

      if (result.error || result.warning) {
        setError(
          [
            `Saved for ${result.created} worker(s), ${result.timesheetsCreated} timesheet day(s).`,
            result.error,
            result.warning,
          ]
            .filter(Boolean)
            .join(" ")
        );
        return;
      }

      onClose();
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Unexpected error while saving leave.";
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={calendarModalOverlayClass} onClick={onClose}>
      <div
        className={`${modalClass} flex max-h-[90vh] max-w-2xl flex-col overflow-hidden`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Bulk Leave</h2>
            <p className="text-sm text-slate-500">
              Schedule leave for selected workers by state. Approved leave creates the
              standard 8-hour timesheet entries (state report caps still apply).
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5 text-slate-400" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          <label className="block space-y-1">
            <span className={labelClass}>Leave Type</span>
            <select
              className={inputClass}
              value={leaveKind}
              onChange={(event) => setLeaveKind(event.target.value as CalendarLeaveKind)}
            >
              {LEAVE_TYPE_OPTIONS.map((option) => (
                <option key={option.kind} value={option.kind}>
                  {option.label} ({option.displayCode})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className={labelClass}>Date From</span>
              <input
                type="date"
                className={inputClass}
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className={labelClass}>Date To</span>
              <input
                type="date"
                className={inputClass}
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className={labelClass}>State Filter</span>
            <select
              className={inputClass}
              value={stateFilter}
              onChange={(event) =>
                setStateFilter(
                  normalizeScheduledLeaveState(event.target.value) as ScheduledLeaveStateFilter
                )
              }
            >
              {STATE_FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={labelClass}>Select Worker(s)</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={allFilteredSelected ? deselectAllFiltered : selectAllFiltered}
                  className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-orange-50"
                >
                  {allFilteredSelected ? "Deselect All" : "Select All"}
                </button>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  placeholder="Search workers…"
                  className={`${inputClass} pl-9`}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
              </div>
              <select
                className={inputClass}
                value={tradeFilter}
                onChange={(event) => setTradeFilter(event.target.value)}
              >
                <option value="">All trades</option>
                {tradeOptions.map((trade) => (
                  <option key={trade} value={trade}>
                    {trade}
                  </option>
                ))}
              </select>
            </div>
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
              {filteredWorkers.length === 0 ? (
                <p className="p-3 text-sm text-slate-500">No workers match.</p>
              ) : (
                filteredWorkers.map((worker) => {
                  const stateLabel =
                    normalizeWorkerStateRegion(worker.state) ??
                    (worker.state?.trim() || "—");
                  return (
                    <label
                      key={worker.id}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={selectedWorkerIds.has(worker.id)}
                        onChange={() => toggleWorker(worker.id)}
                        className="rounded border-slate-300 text-orange-500"
                      />
                      <span className="text-sm text-slate-800">
                        {getWorkerDisplayName(worker)}
                        <span className="ml-1 text-xs text-slate-500">
                          · {stateLabel}
                          {worker.trade ? ` · ${worker.trade}` : ""}
                        </span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>
            <p className="text-xs text-slate-500">
              {selectedWorkerIds.size} worker(s) selected
              {stateFilter !== "ALL"
                ? ` (${filteredSelectedCount} in ${stateFilter})`
                : ""}
              .
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
            <input
              type="checkbox"
              checked={applyToFutureWorkers}
              onChange={(event) => setApplyToFutureWorkers(event.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-orange-500"
            />
            <span>
              <span className="block text-sm font-medium text-slate-800">
                Apply to future workers added before this date
              </span>
              <span className="mt-0.5 block text-xs text-slate-500">
                {isHolidayLeaveKind(leaveKind)
                  ? "Recommended for public holidays / picnic days / RDOs. New starters whose start (or creation) date is on or before this leave will inherit it automatically."
                  : "When enabled, new workers matching this state filter will also receive this leave if they start on or before the leave date."}
              </span>
            </span>
          </label>

          <label className="block space-y-1">
            <span className={labelClass}>Notes / Reason</span>
            <textarea
              className={`${inputClass} min-h-[90px]`}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Optional reason or notes…"
            />
          </label>

          {error ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </p>
          ) : null}
        </div>

        <div className="mt-4 flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || selectedWorkerIds.size === 0}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Save Leave
          </button>
        </div>
      </div>
    </div>
  );
}
