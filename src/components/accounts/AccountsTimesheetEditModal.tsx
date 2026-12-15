"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, X } from "lucide-react";
import {
  isLeavePreviewTimesheetRow,
  resolveTimesheetPayRule,
  formatTimesheetDatePeriod,
  type AccountsTimesheetRow,
} from "@/lib/accounts-timesheets";
import { mergeAccountsTimesheetRow } from "@/lib/accounts-timesheet-update";
import type { PayRateRule } from "@/lib/pay-rates-and-rules";
import {
  fetchTimesheetFormOptions,
  type TimesheetProject,
  type TimesheetTask,
} from "@/lib/timesheet-options";
import {
  isAdvanceTimesheetDate,
  validateTimesheetWorkDate,
} from "@/lib/timesheet-utils";
import { validateActBreakRequirement } from "@/lib/timesheet-act-break-validation";
import { resolvePayRuleTemplateNameForWorker } from "@/lib/worker-pay-rule-assignment";
import {
  isLeaveLineCategory,
  resolveLineCategory,
} from "@/lib/timesheet-line-items";
import { calculateTimesheetPay } from "@/lib/calculateTimesheetPay";
import { browserAuthHeaders } from "@/lib/browser-auth-headers";
import { isProjectUuid } from "@/lib/project-resolver";
import AccountsTimesheetEntryForm, {
  computeTimesheetFormTotals,
  createBlankTimesheetEntry,
  timesheetEntryToActivity,
  type AccountsTimesheetFormEntry,
} from "@/components/accounts/AccountsTimesheetEntryForm";
import TimesheetAdvanceEntryBadge from "@/components/workers/TimesheetAdvanceEntryBadge";
import TimesheetLeaveEntryBadge from "@/components/workers/TimesheetLeaveEntryBadge";
import TimesheetPayBreakdownPanel from "@/components/accounts/TimesheetPayBreakdownPanel";
import { resolveLeaveTimesheetDisplay } from "@/lib/leave-timesheet-rules";
import {
  modalBodyClass,
  modalOverlayClass,
  modalShellClass,
  modalStickyFooterClass,
} from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

interface AccountsTimesheetEditModalProps {
  timesheet: AccountsTimesheetRow;
  payRules: PayRateRule[];
  readOnly?: boolean;
  onClose: () => void;
  onSaved: (row: AccountsTimesheetRow) => void;
  onError: (message: string) => void;
}

function sliceTime(value: string | null | undefined, fallback: string): string {
  const raw = value?.slice(0, 5) ?? "";
  return raw || fallback;
}

function entriesFromTimesheet(timesheet: AccountsTimesheetRow): {
  entries: AccountsTimesheetFormEntry[];
  showSecondEntry: boolean;
} {
  const projectId = timesheet.project_id ?? "";
  const breakMinutes = Math.max(
    0,
    Math.round(
      Number(timesheet.break_minutes) ||
        Number(timesheet.break_hours || 0) * 60 ||
        0
    )
  );
  const activities = timesheet.activities ?? [];
  if (activities.length === 0) {
    return {
      showSecondEntry: false,
      entries: [
        {
          ...createBlankTimesheetEntry("work", projectId),
          id: `entry-${timesheet.id}`,
          startTime: sliceTime(timesheet.start_time, "06:30"),
          endTime: sliceTime(timesheet.finish_time, "14:30"),
          breakMinutes,
        },
      ],
    };
  }

  const entries = activities.slice(0, 2).map((activity, index) => {
    const category = resolveLineCategory(activity);
    const isLeave = isLeaveLineCategory(category);
    return {
      id: activity.id || `entry-${index + 1}`,
      projectId,
      category,
      durationMode:
        activity.durationMode ??
        (isLeave &&
        sliceTime(activity.startTime, "") === "06:30" &&
        sliceTime(activity.endTime, "") === "14:30"
          ? "full_day"
          : "partial"),
      startTime: sliceTime(activity.startTime, timesheet.start_time || "06:30"),
      endTime: sliceTime(activity.endTime, timesheet.finish_time || "14:30"),
      breakMinutes: !isLeave && index === 0 ? breakMinutes : 0,
    } satisfies AccountsTimesheetFormEntry;
  });

  return { entries, showSecondEntry: entries.length > 1 };
}

function formatSubmittedAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export default function AccountsTimesheetEditModal({
  timesheet,
  payRules,
  readOnly = false,
  onClose,
  onSaved,
  onError,
}: AccountsTimesheetEditModalProps) {
  const canEdit = !readOnly;
  const initial = useMemo(() => entriesFromTimesheet(timesheet), [timesheet]);
  const leaveDisplay = resolveLeaveTimesheetDisplay(timesheet);
  const assignedPayRuleName =
    resolveTimesheetPayRule(timesheet, payRules)?.rule_name ??
    resolvePayRuleTemplateNameForWorker(timesheet.worker_state);

  const [workDate, setWorkDate] = useState(timesheet.work_date.slice(0, 10));
  const [taskId, setTaskId] = useState("");
  const [tasks, setTasks] = useState<TimesheetTask[]>([]);
  const [projects, setProjects] = useState<TimesheetProject[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [entries, setEntries] = useState(initial.entries);
  const [showSecondEntry, setShowSecondEntry] = useState(initial.showSecondEntry);
  const [notes, setNotes] = useState(timesheet.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchTimesheetFormOptions().then((result) => {
      if (cancelled) return;
      setProjects(result.projects);
      setTasks(result.tasks);
      setOptionsError(result.error);
      const trade = timesheet.worker_trade?.trim().toLowerCase() ?? "";
      const matched = result.tasks.find((task) => task.name.trim().toLowerCase() === trade);
      if (matched) setTaskId(matched.id);
      setOptionsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [timesheet.worker_trade]);

  const selectedTask = tasks.find((task) => task.id === taskId) ?? null;
  const visibleEntries = showSecondEntry ? entries.slice(0, 2) : entries.slice(0, 1);
  const totals = computeTimesheetFormTotals(visibleEntries);
  const primary = visibleEntries[0];
  const primaryProject =
    projects.find((project) => project.id === primary?.projectId) ?? null;
  const rowEntries = visibleEntries.filter(
    (entry, index) => index === 0 || entry.projectId === primary?.projectId
  );
  const extraEntries = visibleEntries.filter(
    (entry, index) => index > 0 && entry.projectId !== primary?.projectId
  );

  const draftTimesheet = useMemo<AccountsTimesheetRow>(() => {
    const activities = rowEntries.map(timesheetEntryToActivity);
    const rowTotals = computeTimesheetFormTotals(rowEntries);
    return {
      ...timesheet,
      work_date: workDate,
      project_id: primary?.projectId || timesheet.project_id,
      project_name: primaryProject
        ? `${primaryProject.client} ${primaryProject.project}`.trim()
        : timesheet.project_name,
      worker_trade: selectedTask?.name ?? timesheet.worker_trade,
      start_time: activities[0]?.startTime || timesheet.start_time,
      finish_time: activities[activities.length - 1]?.endTime || timesheet.finish_time,
      break_minutes: Math.round(rowTotals.breakHours * 60),
      break_hours: rowTotals.breakHours,
      total_hours: rowTotals.dailyTotalHours,
      daily_total_hours: rowTotals.dailyTotalHours,
      work_hours: rowTotals.workHours,
      notes: notes.trim() || null,
      activities,
    };
  }, [timesheet, workDate, primary, primaryProject, selectedTask, rowEntries, notes]);

  const payRule = useMemo(
    () => resolveTimesheetPayRule(draftTimesheet, payRules),
    [draftTimesheet, payRules]
  );

  const handleSave = async () => {
    if (!canEdit || !primary) return;
    setFormError(null);

    const dateError = validateTimesheetWorkDate(workDate);
    if (dateError) {
      setFormError(dateError);
      onError(dateError);
      return;
    }

    for (const [index, entry] of visibleEntries.entries()) {
      if (!isProjectUuid(entry.projectId)) {
        const message = `Please select a project for Entry ${index + 1}.`;
        setFormError(message);
        onError(message);
        return;
      }
      const activity = timesheetEntryToActivity(entry);
      const actBreakError = validateActBreakRequirement({
        workerState: timesheet.worker_state,
        payRuleName: assignedPayRuleName,
        submit: true,
        breaks: [],
        breakMinutes: isLeaveLineCategory(entry.category)
          ? 0
          : Math.max(0, Number(entry.breakMinutes) || 0),
        activities: [activity],
        startTime: entry.startTime,
        endTime: entry.endTime,
      });
      if (actBreakError) {
        const message = `Entry ${index + 1}: ${actBreakError}`;
        setFormError(message);
        onError(message);
        return;
      }
    }

    if (!Number.isFinite(totals.dailyTotalHours) || totals.dailyTotalHours < 0) {
      const message = "Daily total hours are invalid.";
      setFormError(message);
      onError(message);
      return;
    }

    const overtimeHours = payRule
      ? calculateTimesheetPay(draftTimesheet, payRule, {
          hsrApplicable: timesheet.worker_is_hsr ?? false,
          isApprentice: timesheet.worker_is_apprentice ?? false,
          hasCompanyVehicle: timesheet.worker_has_company_vehicle ?? false,
        }).overtime_hours
      : undefined;

    setSaving(true);
    try {
      const headers = await browserAuthHeaders();
      const response = await fetch(
        `/api/accounts/timesheets/${encodeURIComponent(timesheet.id)}`,
        {
          method: "PATCH",
          credentials: "same-origin",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            workDate,
            projectId: primary.projectId,
            timesheetProject: primaryProject
              ? {
                  id: primaryProject.id,
                  client: primaryProject.client,
                  project: primaryProject.project,
                  address: primaryProject.address,
                }
              : null,
            workerTrade: selectedTask?.name ?? timesheet.worker_trade ?? null,
            notes: notes.trim() || null,
            workerState: timesheet.worker_state ?? null,
            breakMinutes: rowEntries.reduce((sum, entry) => {
              if (isLeaveLineCategory(entry.category)) return sum;
              return sum + Math.max(0, Number(entry.breakMinutes) || 0);
            }, 0),
            activities: rowEntries.map(timesheetEntryToActivity),
            overtimeHours,
          }),
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        timesheet?: AccountsTimesheetRow;
      } | null;
      if (!response.ok || !payload?.timesheet) {
        const message = payload?.error?.trim() || "Failed to update timesheet.";
        setFormError(message);
        onError(message);
        return;
      }

      if (extraEntries.length > 0) {
        const extraResponse = await fetch("/api/accounts/timesheets/approve-submit", {
          method: "POST",
          credentials: "same-origin",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            workerId: timesheet.worker_id,
            workerName: timesheet.worker_name,
            workDate,
            timesheetTaskName: selectedTask?.name ?? timesheet.worker_trade ?? null,
            workerTrade: selectedTask?.name ?? timesheet.worker_trade ?? null,
            workerState: timesheet.worker_state ?? null,
            notes: notes.trim() || null,
            entries: extraEntries.map((entry) => {
              const project = projects.find((item) => item.id === entry.projectId);
              const activity = timesheetEntryToActivity(entry);
              return {
                projectId: entry.projectId,
                timesheetProject: project
                  ? {
                      id: project.id,
                      client: project.client,
                      project: project.project,
                      address: project.address,
                    }
                  : null,
                category: activity.category,
                startTime: activity.startTime,
                endTime: activity.endTime,
                breakMinutes: isLeaveLineCategory(entry.category)
                  ? 0
                  : Math.max(0, Number(entry.breakMinutes) || 0),
                activities: [activity],
                breaks: [],
              };
            }),
          }),
        });
        const extraPayload = (await extraResponse.json().catch(() => null)) as {
          error?: string;
        } | null;
        if (!extraResponse.ok) {
          const message =
            extraPayload?.error?.trim() ||
            "The timesheet was saved, but the second entry could not be created.";
          setFormError(message);
          onError(message);
          onSaved(mergeAccountsTimesheetRow(draftTimesheet, payload.timesheet));
          return;
        }
      }

      onSaved(mergeAccountsTimesheetRow(draftTimesheet, payload.timesheet));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to update timesheet.";
      setFormError(message);
      onError(message);
    } finally {
      setSaving(false);
    }
  };

  const submittedLabel = formatSubmittedAt(timesheet.submitted_at);
  const fieldDisabled = !canEdit || saving;

  return (
    <div className={cn(modalOverlayClass, "z-[70]")} onClick={onClose}>
      <div
        className={cn(modalShellClass, "max-w-3xl")}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="timesheet-edit-title"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div>
            <h3 id="timesheet-edit-title" className="text-lg font-bold text-slate-900">
              {canEdit ? "View/Edit Timesheet" : "Timesheet Details"}
            </h3>
            <p className="text-sm text-slate-500">
              {timesheet.worker_name} · {formatTimesheetDatePeriod(timesheet.work_date)}
              {leaveDisplay ? (
                <>
                  {" "}
                  <TimesheetLeaveEntryBadge
                    className="align-middle"
                    label={leaveDisplay.label}
                    badgeClass={leaveDisplay.badgeClass}
                  />
                </>
              ) : null}
              {isAdvanceTimesheetDate(timesheet.work_date) ? (
                <>
                  {" "}
                  <TimesheetAdvanceEntryBadge className="align-middle" />
                </>
              ) : null}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-600 text-white shadow-sm hover:bg-red-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className={modalBodyClass}>
          <div className="mb-5 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Name
              </p>
              <p className="mt-1 text-sm font-medium text-slate-900">{timesheet.worker_name}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Job / Role
              </p>
              <p className="mt-1 text-sm font-medium text-slate-900">
                {timesheet.worker_trade ?? "—"}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                State / Pay Rule
              </p>
              <p className="mt-1 text-sm font-medium text-slate-900">
                {timesheet.worker_state ?? "—"} · {assignedPayRuleName ?? "—"}
              </p>
            </div>
          </div>

          <div className="mb-5 flex flex-wrap items-center gap-4 text-sm text-slate-600">
            <p>
              <span className="font-semibold text-slate-700">Status:</span>{" "}
              {timesheet.status || "—"}
            </p>
            {submittedLabel ? (
              <p>
                <span className="font-semibold text-slate-700">Submitted:</span> {submittedLabel}
              </p>
            ) : null}
          </div>

          {timesheet.signature_url ? (
            <div className="mb-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Worker signature
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={timesheet.signature_url}
                alt="Worker signature"
                className="mt-2 max-h-24 rounded-lg border border-slate-200 bg-white p-2"
              />
            </div>
          ) : null}

          {isLeavePreviewTimesheetRow(timesheet) ? (
            <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              This leave row has not been saved as a timesheet yet. Saving stores it so it can be edited or deleted like any other entry.
            </p>
          ) : null}

          {formError ? (
            <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>
          ) : null}

          <AccountsTimesheetEntryForm
            workDate={workDate}
            onWorkDateChange={setWorkDate}
            tasks={tasks}
            taskId={taskId}
            onTaskIdChange={setTaskId}
            optionsLoading={optionsLoading}
            optionsError={optionsError}
            projects={projects}
            entries={entries}
            showSecondEntry={showSecondEntry}
            onEntriesChange={setEntries}
            onShowSecondEntryChange={setShowSecondEntry}
            notes={notes}
            onNotesChange={setNotes}
            workerState={timesheet.worker_state}
            payRuleName={assignedPayRuleName}
            disabled={fieldDisabled}
          />

          {!readOnly ? (
            <div className="mt-5">
              <TimesheetPayBreakdownPanel timesheet={draftTimesheet} payRule={payRule} />
            </div>
          ) : null}
        </div>

        <div className={cn(modalStickyFooterClass, "flex justify-end gap-2 pb-4")}>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
          >
            {canEdit ? "Cancel" : "Close"}
          </button>
          {canEdit ? (
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Save Changes
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
