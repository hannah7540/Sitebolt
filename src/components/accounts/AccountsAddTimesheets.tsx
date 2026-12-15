"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, UserRound } from "lucide-react";
import AccountsNav from "@/components/accounts/AccountsNav";
import AccountsTimesheetEntryForm, {
  computeTimesheetFormTotals,
  createBlankTimesheetEntry,
  timesheetEntryToActivity,
  type AccountsTimesheetFormEntry,
} from "@/components/accounts/AccountsTimesheetEntryForm";
import WorkerSearchSelect from "@/components/assets/WorkerSearchSelect";
import Toast from "@/components/ui/Toast";
import { useFormToast } from "@/hooks/useFormToast";
import { isHiredLabourWorker } from "@/lib/hired-labour";
import { fetchAllWorkers, isWorkerDeleted, type Worker } from "@/lib/supabase";
import {
  fetchTimesheetFormOptions,
  type TimesheetProject,
  type TimesheetTask,
} from "@/lib/timesheet-options";
import {
  localIsoDate,
  validateLineItemTimeRange,
  validateTimesheetWorkDate,
} from "@/lib/timesheet-utils";
import { isLeaveLineCategory } from "@/lib/timesheet-line-items";
import { WEEKEND_LEAVE_TIMESHEET_MESSAGE } from "@/lib/leave-timesheet-rules";
import { isWeekendIso } from "@/lib/scheduler-utils";
import { resolvePayRuleTemplateNameForWorker } from "@/lib/worker-pay-rule-assignment";
import { validateActBreakRequirement } from "@/lib/timesheet-act-break-validation";
import { getWorkerDisplayName } from "@/lib/worker-utils";
import { isProjectUuid } from "@/lib/project-resolver";
import { cardClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

function resolveWorkerUuid(worker: Worker | null | undefined): string | null {
  const workerId = worker?.id?.trim() || "";
  return isProjectUuid(workerId) ? workerId : null;
}

function isActiveWorker(worker: Worker): boolean {
  if (isWorkerDeleted(worker)) return false;
  if (isHiredLabourWorker(worker)) return false;
  return worker.status !== "Revoked" && !worker.is_revoked && !worker.is_archived;
}

function resolveWorkerTrade(worker: Worker): string {
  return (
    worker.trade?.trim() ||
    (worker as { trade_role?: string | null }).trade_role?.trim() ||
    "—"
  );
}

export default function AccountsAddTimesheets() {
  const todayIso = localIsoDate();
  const { toast, showError, showSuccess, dismissToast } = useFormToast();

  const [workers, setWorkers] = useState<Worker[]>([]);
  const [workersLoading, setWorkersLoading] = useState(true);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);

  const [projects, setProjects] = useState<TimesheetProject[]>([]);
  const [tasks, setTasks] = useState<TimesheetTask[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);

  const [workDate, setWorkDate] = useState(todayIso);
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [notes, setNotes] = useState("");
  const [entries, setEntries] = useState<AccountsTimesheetFormEntry[]>([
    createBlankTimesheetEntry(),
  ]);
  const [showSecondEntry, setShowSecondEntry] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showViewLink, setShowViewLink] = useState(false);

  const loadWorkers = useCallback(async () => {
    setWorkersLoading(true);
    const result = await fetchAllWorkers();
    setWorkers(result.workers.filter(isActiveWorker));
    setWorkersLoading(false);
  }, []);

  const loadTimesheetOptions = useCallback(async () => {
    setOptionsLoading(true);
    setOptionsError(null);
    const result = await fetchTimesheetFormOptions();
    setProjects(result.projects);
    setTasks(result.tasks);
    if (result.error) {
      setOptionsError(result.error);
    }
    setOptionsLoading(false);
  }, []);

  useEffect(() => {
    void loadWorkers();
    void loadTimesheetOptions();
  }, [loadWorkers, loadTimesheetOptions]);

  const selectedWorker = useMemo(
    () => workers.find((worker) => worker.id === selectedWorkerId) ?? null,
    [workers, selectedWorkerId]
  );

  const selectedTask = useMemo(
    () => tasks.find((task) => task.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId]
  );

  const visibleEntries = useMemo(
    () => (showSecondEntry ? entries.slice(0, 2) : entries.slice(0, 1)),
    [entries, showSecondEntry]
  );

  const totals = useMemo(
    () => computeTimesheetFormTotals(visibleEntries),
    [visibleEntries]
  );

  const payRuleLabel = useMemo(() => {
    if (!selectedWorker) return "—";
    return resolvePayRuleTemplateNameForWorker(selectedWorker.state) ?? "—";
  }, [selectedWorker]);

  const lineItemErrors = useMemo(
    () =>
      visibleEntries.map((entry) =>
        validateLineItemTimeRange(entry.startTime, entry.endTime)
      ),
    [visibleEntries]
  );

  const resetForm = () => {
    setWorkDate(todayIso);
    setSelectedTaskId("");
    setNotes("");
    setEntries([createBlankTimesheetEntry()]);
    setShowSecondEntry(false);
  };

  const handleWorkerChange = (workerId: string | null) => {
    const nextId = workerId?.trim() || null;
    const workerUuid = nextId && isProjectUuid(nextId) ? nextId : null;
    setSelectedWorkerId(workerUuid);
    setShowViewLink(false);

    if (!workerUuid) return;

    const worker = workers.find((item) => item.id === workerUuid);
    if (!worker) return;

    const assignedProjectId =
      worker.assigned_project_id &&
      projects.some((project) => project.id === worker.assigned_project_id)
        ? worker.assigned_project_id
        : "";

    setEntries((rows) =>
      rows.map((row) => ({
        ...row,
        projectId: row.projectId || assignedProjectId,
      }))
    );

    const tradeName = resolveWorkerTrade(worker);
    const matchedTask = tasks.find(
      (task) => task.name.toLowerCase() === tradeName.toLowerCase()
    );
    if (matchedTask) {
      setSelectedTaskId(matchedTask.id);
    }
  };

  const handleSubmit = async () => {
    if (!selectedWorker) {
      showError("Please select a worker.");
      return;
    }

    const workerUuid = resolveWorkerUuid(selectedWorker);
    if (!workerUuid) {
      showError("Selected worker is invalid. Refresh the page and try again.");
      return;
    }

    const dateError = validateTimesheetWorkDate(workDate);
    if (dateError) {
      showError(dateError);
      return;
    }

    if (
      isWeekendIso(workDate) &&
      visibleEntries.some((entry) => isLeaveLineCategory(entry.category)) &&
      visibleEntries.every((entry) => isLeaveLineCategory(entry.category))
    ) {
      showError(WEEKEND_LEAVE_TIMESHEET_MESSAGE);
      return;
    }

    if (
      isWeekendIso(workDate) &&
      visibleEntries.some((entry) => isLeaveLineCategory(entry.category))
    ) {
      showError(
        "Leave cannot be entered on Saturday or Sunday. Remove the leave entry — weekend timesheets are for hours worked on site."
      );
      return;
    }

    if (lineItemErrors.some(Boolean)) {
      showError("Fix entry start/finish times before saving.");
      return;
    }

    for (const [index, entry] of visibleEntries.entries()) {
      const project = projects.find((item) => item.id === entry.projectId) ?? null;
      if (!project || !isProjectUuid(entry.projectId?.trim() || "")) {
        showError(`Please select a project for Entry ${index + 1}.`);
        return;
      }
    }

    if (totals.dailyTotalHours <= 0) {
      showError("Daily total must be greater than 0 hours.");
      return;
    }

    for (const [index, entry] of visibleEntries.entries()) {
      const activity = timesheetEntryToActivity(entry);
      const actBreakError = validateActBreakRequirement({
        workerState: selectedWorker.state,
        payRuleName: payRuleLabel === "—" ? null : payRuleLabel,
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
        showError(`Entry ${index + 1}: ${actBreakError}`);
        return;
      }
    }

    setSubmitting(true);
    setShowViewLink(false);

    try {
      const payloadEntries = visibleEntries.map((entry) => {
        const project = projects.find((item) => item.id === entry.projectId)!;
        const activity = timesheetEntryToActivity(entry);
        return {
          projectId: entry.projectId.trim(),
          timesheetProject: {
            id: entry.projectId.trim(),
            client: project.client?.trim() || "",
            project: project.project?.trim() || "",
            address: project.address?.trim() || "",
          },
          category: activity.category,
          leaveType: activity.category,
          startTime: activity.startTime?.trim() || "06:30",
          endTime: activity.endTime?.trim() || "14:30",
          breakMinutes: isLeaveLineCategory(entry.category)
            ? 0
            : Math.max(0, Number(entry.breakMinutes) || 0),
          activities: [
            {
              id: activity.id?.trim() || `activity-${activity.startTime}`,
              startTime: activity.startTime?.trim() || "06:30",
              endTime: activity.endTime?.trim() || "14:30",
              label: activity.label?.trim() || "",
              category: activity.category,
            },
          ],
          breaks: [],
        };
      });

      const response = await fetch("/api/accounts/timesheets/approve-submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workerId: workerUuid,
          workerName: getWorkerDisplayName(selectedWorker),
          workDate,
          timesheetTaskName:
            selectedTask?.name?.trim() || resolveWorkerTrade(selectedWorker),
          workerTrade:
            selectedTask?.name?.trim() || resolveWorkerTrade(selectedWorker),
          workerState: selectedWorker.state?.trim() || null,
          notes: notes.trim() || null,
          entries: payloadEntries,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        workerName?: string;
        entryCount?: number;
      } | null;

      if (!response.ok) {
        showError(payload?.error ?? "Failed to submit timesheet.");
        return;
      }

      const workerName =
        payload?.workerName ?? getWorkerDisplayName(selectedWorker);
      const entryCount = payload?.entryCount ?? payloadEntries.length;
      showSuccess(
        entryCount > 1
          ? `Submitted and approved ${entryCount} timesheet entries for ${workerName}.`
          : `Timesheet submitted and approved for ${workerName}.`
      );
      resetForm();
      setShowViewLink(true);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to submit timesheet.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <AccountsNav />

      <div>
        <h1 className="text-2xl font-bold text-slate-900">Add Timesheets</h1>
        <p className="mt-1 text-sm text-slate-600">
          Submit and approve timesheets on behalf of workers. Use a second entry for
          split shifts (for example work + leave on the same day).
        </p>
      </div>

      <div className={cn(cardClass, "space-y-6 p-6")}>
        {workersLoading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
            Loading workers…
          </div>
        ) : (
          <WorkerSearchSelect
            id="worker-search"
            mode="single"
            label="Select Worker"
            workers={workers}
            selected={selectedWorkerId}
            onChange={handleWorkerChange}
            getWorkerLabel={(worker) =>
              worker.full_name?.trim() ||
              worker.name?.trim() ||
              getWorkerDisplayName(worker)
            }
            placeholder="Search by name, email, or mobile…"
            searchPlaceholder="Search by name, email, or mobile…"
            allowClear
          />
        )}

        {selectedWorker ? (
          <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Name
              </p>
              <p className="mt-1 text-sm font-medium text-slate-900">
                {getWorkerDisplayName(selectedWorker)}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Job / Role
              </p>
              <p className="mt-1 text-sm font-medium text-slate-900">
                {resolveWorkerTrade(selectedWorker)}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                State / Pay Rule
              </p>
              <p className="mt-1 text-sm font-medium text-slate-900">
                {selectedWorker.state ?? "—"} · {payRuleLabel}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500">
            <UserRound className="h-5 w-5 shrink-0 text-slate-400" />
            Select a worker above to enter their timesheet.
          </div>
        )}

        {selectedWorker ? (
          <div className="space-y-5 border-t border-slate-200 pt-6">
            <AccountsTimesheetEntryForm
              workDate={workDate}
              onWorkDateChange={setWorkDate}
              tasks={tasks}
              taskId={selectedTaskId}
              onTaskIdChange={setSelectedTaskId}
              optionsLoading={optionsLoading}
              optionsError={optionsError}
              projects={projects}
              entries={entries}
              showSecondEntry={showSecondEntry}
              onEntriesChange={setEntries}
              onShowSecondEntryChange={setShowSecondEntry}
              notes={notes}
              onNotesChange={setNotes}
              workerState={selectedWorker.state}
              payRuleName={payRuleLabel === "—" ? null : payRuleLabel}
              disabled={submitting}
            />

            <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Submitting…
                  </>
                ) : showSecondEntry ? (
                  "Approve & Submit Dual Entries"
                ) : (
                  "Approve & Submit Timesheet"
                )}
              </button>

              {showViewLink ? (
                <Link
                  href="/accounts/timesheets"
                  className="text-sm font-semibold text-orange-600 hover:text-orange-700"
                >
                  View in Accounts Timesheets →
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {toast ? (
        <Toast message={toast.message} variant={toast.variant} onDismiss={dismissToast} />
      ) : null}
    </div>
  );
}
