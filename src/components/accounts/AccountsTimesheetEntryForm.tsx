"use client";

import { Loader2, Plus, Trash2 } from "lucide-react";
import {
  formatTimesheetProjectDisplayName,
  formatTimesheetProjectOptionLabel,
  groupTimesheetProjectsByClient,
  type TimesheetProject,
  type TimesheetTask,
} from "@/lib/timesheet-options";
import {
  calculateDailyTotalsFromSlots,
  formatTimesheetHoursLabel,
  validateLineItemTimeRange,
} from "@/lib/timesheet-utils";
import {
  createChainedLineItem,
  createDefaultLineItem,
  isLeaveLineCategory,
  syncLineItemFields,
  TIMESHEET_LINE_CATEGORY_OPTIONS,
  type TimesheetDurationMode,
  type TimesheetLineCategory,
} from "@/lib/timesheet-line-items";
import {
  mandatoryTimesheetBreakMessage,
  requiresMandatoryTimesheetBreak,
} from "@/lib/timesheet-act-break-validation";
import { inputClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

export type AccountsTimesheetFormEntry = {
  id: string;
  projectId: string;
  category: TimesheetLineCategory;
  durationMode: TimesheetDurationMode;
  startTime: string;
  endTime: string;
  breakMinutes: number;
};

export function createBlankTimesheetEntry(
  category: TimesheetLineCategory = "work",
  projectId = ""
): AccountsTimesheetFormEntry {
  const line = syncLineItemFields(createDefaultLineItem(category));
  return {
    id: line.id,
    projectId,
    category: line.category ?? "work",
    durationMode: isLeaveLineCategory(category) ? "full_day" : "partial",
    startTime: line.startTime,
    endTime: line.endTime,
    breakMinutes: 0,
  };
}

export function timesheetEntryToActivity(entry: AccountsTimesheetFormEntry) {
  const isLeave = isLeaveLineCategory(entry.category);
  return syncLineItemFields({
    ...createDefaultLineItem(entry.category),
    id: entry.id,
    category: entry.category,
    durationMode: isLeave ? entry.durationMode : "partial",
    startTime: entry.startTime,
    endTime: entry.endTime,
  });
}

export function computeTimesheetFormTotals(entries: AccountsTimesheetFormEntry[]) {
  const activities = entries.map(timesheetEntryToActivity);
  const base = calculateDailyTotalsFromSlots(activities, []);
  const breakMinutes = entries.reduce((sum, entry) => {
    if (isLeaveLineCategory(entry.category)) return sum;
    return sum + Math.max(0, Number(entry.breakMinutes) || 0);
  }, 0);
  if (breakMinutes <= 0) return base;

  const breakHours = Math.round((breakMinutes / 60) * 100) / 100;
  const grossWorkHours = base.grossWorkHours;
  const workHours = Math.max(
    0,
    Math.round((grossWorkHours - breakHours) * 100) / 100
  );
  return {
    ...base,
    breakHours,
    workHours,
    grossWorkHours,
    dailyTotalHours: Math.max(
      0,
      Math.round((grossWorkHours + base.leaveHours) * 100) / 100
    ),
  };
}

interface AccountsTimesheetEntryFormProps {
  workDate: string;
  onWorkDateChange: (value: string) => void;
  tasks: TimesheetTask[];
  taskId: string;
  onTaskIdChange: (value: string) => void;
  optionsLoading: boolean;
  optionsError: string | null;
  projects: TimesheetProject[];
  entries: AccountsTimesheetFormEntry[];
  showSecondEntry: boolean;
  onEntriesChange: (entries: AccountsTimesheetFormEntry[]) => void;
  onShowSecondEntryChange: (show: boolean) => void;
  notes: string;
  onNotesChange: (value: string) => void;
  workerState?: string | null;
  payRuleName?: string | null;
  disabled?: boolean;
}

export default function AccountsTimesheetEntryForm({
  workDate,
  onWorkDateChange,
  tasks,
  taskId,
  onTaskIdChange,
  optionsLoading,
  optionsError,
  projects,
  entries,
  showSecondEntry,
  onEntriesChange,
  onShowSecondEntryChange,
  notes,
  onNotesChange,
  workerState,
  payRuleName,
  disabled = false,
}: AccountsTimesheetEntryFormProps) {
  const projectGroups = groupTimesheetProjectsByClient(projects);
  const visibleEntries = showSecondEntry ? entries.slice(0, 2) : entries.slice(0, 1);
  const totals = computeTimesheetFormTotals(visibleEntries);
  const breakJurisdiction = { workerState, payRuleName };
  const breakRequiredMessage = mandatoryTimesheetBreakMessage(breakJurisdiction);

  const updateEntry = (id: string, updates: Partial<AccountsTimesheetFormEntry>) => {
    onEntriesChange(
      entries.map((row) => (row.id === id ? { ...row, ...updates } : row))
    );
  };

  const handleCategoryChange = (id: string, category: TimesheetLineCategory) => {
    if (isLeaveLineCategory(category)) {
      updateEntry(id, {
        category,
        durationMode: "full_day",
        startTime: "06:30",
        endTime: "14:30",
        breakMinutes: 0,
      });
      return;
    }
    updateEntry(id, { category, durationMode: "partial" });
  };

  const handleDurationModeChange = (id: string, durationMode: TimesheetDurationMode) => {
    if (durationMode === "full_day") {
      updateEntry(id, {
        durationMode,
        startTime: "06:30",
        endTime: "14:30",
      });
      return;
    }
    updateEntry(id, { durationMode });
  };

  const handleAddSecondEntry = () => {
    const first = entries[0] ?? createBlankTimesheetEntry();
    const chained = createChainedLineItem(timesheetEntryToActivity(first), "work");
    const second: AccountsTimesheetFormEntry = {
      id: chained.id,
      projectId: first.projectId,
      category: chained.category ?? "work",
      durationMode: "partial",
      startTime: chained.startTime,
      endTime: chained.endTime,
      breakMinutes: 0,
    };
    onEntriesChange([first, second]);
    onShowSecondEntryChange(true);
  };

  const handleRemoveSecondEntry = () => {
    onShowSecondEntryChange(false);
    onEntriesChange([entries[0] ?? createBlankTimesheetEntry()]);
  };

  const entryRequiresBreak = (entry: AccountsTimesheetFormEntry) => {
    if (isLeaveLineCategory(entry.category)) return false;
    return requiresMandatoryTimesheetBreak({
      ...breakJurisdiction,
      startTime: entry.startTime,
      endTime: entry.endTime,
      activities: [timesheetEntryToActivity(entry)],
    });
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="shift-date" className={labelClass}>
            Shift Date
          </label>
          <input
            id="shift-date"
            type="date"
            value={workDate}
            disabled={disabled}
            onChange={(event) => onWorkDateChange(event.target.value)}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="timesheet-task" className={labelClass}>
            Work Task
          </label>
          {optionsLoading ? (
            <div className="mt-1 flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
              Loading tasks…
            </div>
          ) : (
            <select
              id="timesheet-task"
              value={taskId}
              disabled={disabled || tasks.length === 0}
              onChange={(event) => onTaskIdChange(event.target.value)}
              className={inputClass}
            >
              <option value="">Select a task…</option>
              {tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold uppercase tracking-wide text-slate-700">
            Daily Entries
          </h3>
          {!showSecondEntry && !disabled ? (
            <button
              type="button"
              onClick={handleAddSecondEntry}
              className="inline-flex items-center gap-1 rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-orange-700 hover:bg-orange-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Second Entry
            </button>
          ) : null}
        </div>

        {visibleEntries.map((entry, index) => {
          const isLeave = isLeaveLineCategory(entry.category);
          const timeLocked = isLeave && entry.durationMode === "full_day";
          const selectedProject =
            projects.find((project) => project.id === entry.projectId) ?? null;
          const lineError = validateLineItemTimeRange(entry.startTime, entry.endTime);

          return (
            <div
              key={entry.id}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase text-slate-500">
                  Entry {index + 1}
                </p>
                {index === 1 && !disabled ? (
                  <button
                    type="button"
                    onClick={handleRemoveSecondEntry}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                ) : null}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelClass} htmlFor={`entry-project-${entry.id}`}>
                    Client / Project / Site
                  </label>
                  {optionsLoading ? (
                    <div className="mt-1 flex items-center gap-2 text-sm text-slate-500">
                      <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
                      Loading projects…
                    </div>
                  ) : (
                    <select
                      id={`entry-project-${entry.id}`}
                      value={entry.projectId}
                      disabled={disabled || projects.length === 0}
                      onChange={(event) =>
                        updateEntry(entry.id, { projectId: event.target.value })
                      }
                      className={inputClass}
                    >
                      <option value="">Select a project…</option>
                      {projectGroups.map((group) => (
                        <optgroup key={group.client} label={group.client}>
                          {group.projects.map((project) => (
                            <option key={project.id} value={project.id}>
                              {formatTimesheetProjectOptionLabel(project)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  )}
                  {selectedProject ? (
                    <p className="mt-1 text-xs text-slate-500">
                      {formatTimesheetProjectDisplayName(selectedProject)}
                    </p>
                  ) : null}
                  {optionsError ? (
                    <p className="mt-1 text-xs text-amber-700">{optionsError}</p>
                  ) : null}
                </div>

                <div className="sm:col-span-2">
                  <label className={labelClass} htmlFor={`entry-category-${entry.id}`}>
                    Entry Type / Leave Type
                  </label>
                  <select
                    id={`entry-category-${entry.id}`}
                    value={entry.category}
                    disabled={disabled}
                    onChange={(event) =>
                      handleCategoryChange(
                        entry.id,
                        event.target.value as TimesheetLineCategory
                      )
                    }
                    className={inputClass}
                  >
                    {TIMESHEET_LINE_CATEGORY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>

                {isLeave ? (
                  <div className="sm:col-span-2">
                    <label className={labelClass}>Duration</label>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => handleDurationModeChange(entry.id, "full_day")}
                        className={cn(
                          "rounded-lg px-3 py-2 text-xs font-semibold ring-1 ring-inset disabled:opacity-60",
                          entry.durationMode === "full_day"
                            ? "bg-blue-600 text-white ring-blue-600"
                            : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
                        )}
                      >
                        Full Day (06:30–14:30)
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => handleDurationModeChange(entry.id, "partial")}
                        className={cn(
                          "rounded-lg px-3 py-2 text-xs font-semibold ring-1 ring-inset disabled:opacity-60",
                          entry.durationMode === "partial"
                            ? "bg-blue-600 text-white ring-blue-600"
                            : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
                        )}
                      >
                        Partial Day
                      </button>
                    </div>
                  </div>
                ) : null}

                <div>
                  <label className={labelClass} htmlFor={`entry-start-${entry.id}`}>
                    Start
                  </label>
                  <input
                    id={`entry-start-${entry.id}`}
                    type="time"
                    value={entry.startTime}
                    disabled={disabled || timeLocked}
                    onChange={(event) =>
                      updateEntry(entry.id, {
                        startTime: event.target.value.slice(0, 5),
                        durationMode: "partial",
                      })
                    }
                    className={cn(inputClass, timeLocked && "bg-slate-100")}
                  />
                </div>

                <div>
                  <label className={labelClass} htmlFor={`entry-end-${entry.id}`}>
                    Finish
                  </label>
                  <input
                    id={`entry-end-${entry.id}`}
                    type="time"
                    value={entry.endTime}
                    disabled={disabled || timeLocked}
                    onChange={(event) =>
                      updateEntry(entry.id, {
                        endTime: event.target.value.slice(0, 5),
                        durationMode: "partial",
                      })
                    }
                    className={cn(inputClass, timeLocked && "bg-slate-100")}
                  />
                </div>

                {!isLeave ? (
                  <div className="sm:col-span-2">
                    <label className={labelClass} htmlFor={`entry-break-${entry.id}`}>
                      Break (minutes)
                      {entryRequiresBreak(entry) ? " *" : ""}
                    </label>
                    <input
                      id={`entry-break-${entry.id}`}
                      type="number"
                      min={0}
                      step={1}
                      value={entry.breakMinutes}
                      disabled={disabled}
                      onChange={(event) =>
                        updateEntry(entry.id, {
                          breakMinutes: Math.max(0, Number(event.target.value) || 0),
                        })
                      }
                      className={inputClass}
                    />
                    {entryRequiresBreak(entry) ? (
                      <p className="mt-1 text-xs font-semibold text-amber-800">
                        {breakRequiredMessage}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs text-slate-500">
                        Optional for shifts of 4.5 hours or less.
                      </p>
                    )}
                  </div>
                ) : null}
              </div>

              {lineError ? <p className="mt-2 text-sm text-red-600">{lineError}</p> : null}
            </div>
          );
        })}
      </section>

      <div className="grid grid-cols-2 gap-3 rounded-xl border border-blue-100 bg-blue-50 p-4 sm:grid-cols-4">
        <div>
          <p className="text-xs text-slate-500">Work Total</p>
          <p className="text-lg font-bold text-slate-900">
            {formatTimesheetHoursLabel(totals.workHours)}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Leave Total</p>
          <p className="text-lg font-bold text-slate-900">
            {formatTimesheetHoursLabel(totals.leaveHours)}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Break Total</p>
          <p className="text-lg font-bold text-slate-900">
            {formatTimesheetHoursLabel(totals.breakHours)}
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Daily Total</p>
          <p className="text-lg font-bold text-blue-700">
            {formatTimesheetHoursLabel(totals.dailyTotalHours)}
          </p>
        </div>
      </div>

      <div>
        <label htmlFor="shift-notes" className={labelClass}>
          Shift Notes / Work Description
        </label>
        <textarea
          id="shift-notes"
          value={notes}
          disabled={disabled}
          onChange={(event) => onNotesChange(event.target.value)}
          rows={3}
          className={cn(inputClass, "resize-y")}
          placeholder="Optional notes about work performed or allowances…"
        />
      </div>
    </div>
  );
}
