"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Pencil,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import AccountsNav from "@/components/accounts/AccountsNav";
import Toast from "@/components/ui/Toast";
import { useAdminConsoleOptional } from "@/contexts/AdminConsoleContext";
import { useFormToast } from "@/hooks/useFormToast";
import { checkTimesheets } from "@/app/actions/check-timesheets";
import {
  approvalStatusMeta,
  approveAccountsTimesheets,
  checkAccountsTimesheets,
  buildPayrollExportFilename,
  downloadPayrollTimesheetCsv,
  ACCOUNTS_TIMESHEET_STATE_OPTIONS,
  fetchAccountsTimesheets,
  formatTimesheetDatePeriod,
  formatTimesheetLineBreakdownAmount,
  isLeavePreviewTimesheetRow,
  filterAccountsTimesheetsByState,
  timesheetRowMatchesWorkerQuery,
  mergeAdvanceLeaveRequestsIntoTimesheets,
  resolveTimesheetLineBreakdown,
  type AccountsTimesheetLineBreakdown,
  type AccountsTimesheetRow,
  type AccountsTimesheetStateFilter,
} from "@/lib/accounts-timesheets";
import {
  formatTimesheetHours,
  normalizeTimesheetStatus,
  resolveTimesheetDisplayTotals,
  isTimesheetApproved,
  isAdvanceTimesheetDate,
} from "@/lib/timesheet-utils";
import TimesheetAdvanceEntryBadge from "@/components/workers/TimesheetAdvanceEntryBadge";
import TimesheetLeaveEntryBadge from "@/components/workers/TimesheetLeaveEntryBadge";
import AccountsTimesheetEditModal from "@/components/accounts/AccountsTimesheetEditModal";
import AccountsTimesheetCsvImportModal from "@/components/accounts/AccountsTimesheetCsvImportModal";
import { resolveLeaveTimesheetDisplay } from "@/lib/leave-timesheet-rules";
import {
  fetchPayRatesAndRules,
  type PayRateRule,
} from "@/lib/pay-rates-and-rules";
import {
  getPayWeekRange,
  isCurrentPayWeek,
  isDateInPayWeek,
  listPayWeekOptions,
  resolvePayWeekOption,
  shiftPayWeekStart,
} from "@/lib/pay-week-utils";
import { fetchLeaveRequestsNormalized, isLeaveRequestPending } from "@/lib/leave-requests";
import type { LeaveRequest } from "@/lib/supabase";
import { type AccountsAccessRole } from "@/lib/security-roles";
import { browserAuthHeaders } from "@/lib/browser-auth-headers";
import { fetchProjects, getCachedProjects } from "@/lib/project-resolver";
import { cardClass, inputClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

interface AccountsTimesheetsTabProps {
  accountsAccessRole: AccountsAccessRole;
  readOnly?: boolean;
}

type TimesheetSortColumn =
  | "worker"
  | "date"
  | "lineItems"
  | "workTotal"
  | "breakTotal"
  | "dailyTotal"
  | "status";

type TimesheetSortDirection = "asc" | "desc";

interface TimesheetTableRow extends AccountsTimesheetRow {
  displayTotals: ReturnType<typeof resolveTimesheetDisplayTotals>;
  lineBreakdown: AccountsTimesheetLineBreakdown;
}

interface SortableTimesheetHeaderProps {
  label: string;
  column: TimesheetSortColumn;
  sortColumn: TimesheetSortColumn | null;
  sortDirection: TimesheetSortDirection | null;
  onSort: (column: TimesheetSortColumn) => void;
  className?: string;
}

function SortableTimesheetHeader({
  label,
  column,
  sortColumn,
  sortDirection,
  onSort,
  className,
}: SortableTimesheetHeaderProps) {
  const isActive = sortColumn === column;
  const Icon = isActive
    ? sortDirection === "asc"
      ? ArrowUp
      : ArrowDown
    : ArrowUpDown;

  return (
    <th className={cn("px-3 py-3", className)}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          "inline-flex items-center gap-1.5 text-left font-semibold uppercase tracking-wide transition hover:text-slate-800",
          isActive ? "text-slate-900" : "text-slate-500"
        )}
        aria-sort={
          isActive
            ? sortDirection === "asc"
              ? "ascending"
              : "descending"
            : "none"
        }
      >
        <span>{label}</span>
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </button>
    </th>
  );
}

function compareTimesheetRows(
  left: TimesheetTableRow,
  right: TimesheetTableRow,
  column: TimesheetSortColumn,
  direction: TimesheetSortDirection
): number {
  let result = 0;

  switch (column) {
    case "worker":
      result = left.worker_name.localeCompare(right.worker_name, undefined, {
        sensitivity: "base",
      });
      break;
    case "date":
      result = left.work_date.localeCompare(right.work_date);
      break;
    case "lineItems":
      result = left.lineBreakdown.summary.localeCompare(
        right.lineBreakdown.summary,
        undefined,
        { sensitivity: "base" }
      );
      break;
    case "workTotal":
      result = left.displayTotals.workHours - right.displayTotals.workHours;
      break;
    case "breakTotal":
      result = left.displayTotals.breakHours - right.displayTotals.breakHours;
      break;
    case "dailyTotal":
      result =
        left.displayTotals.dailyTotalHours - right.displayTotals.dailyTotalHours;
      break;
    case "status":
      result = normalizeTimesheetStatus(left.status).localeCompare(
        normalizeTimesheetStatus(right.status)
      );
      break;
  }

  return direction === "asc" ? result : -result;
}

function isTimesheetSelectable(row: AccountsTimesheetRow): boolean {
  return !isLeavePreviewTimesheetRow(row);
}

function resolveTimesheetStatusDisplay(row: AccountsTimesheetRow): {
  label: string;
  badgeClass: string;
} {
  if (isLeavePreviewTimesheetRow(row) && isLeaveRequestPending(row.leave_preview_request_status)) {
    return {
      label: "Leave Requested",
      badgeClass: "bg-violet-100 text-violet-800",
    };
  }

  return approvalStatusMeta(row.status);
}

const PAY_WEEK_PAST_COUNT = 52;
const PAY_WEEK_FUTURE_COUNT = 52;

export default function AccountsTimesheetsTab({
  accountsAccessRole,
  readOnly: readOnlyProp,
}: AccountsTimesheetsTabProps) {
  const adminConsole = useAdminConsoleOptional();
  const readOnly = readOnlyProp ?? adminConsole?.accountsReadOnly ?? false;
  const payWeekOptions = useMemo(
    () =>
      listPayWeekOptions({
        pastCount: PAY_WEEK_PAST_COUNT,
        futureCount: PAY_WEEK_FUTURE_COUNT,
      }),
    []
  );
  const currentPayWeek = useMemo(() => getPayWeekRange(new Date()), []);

  const [rows, setRows] = useState<AccountsTimesheetRow[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [payRules, setPayRules] = useState<PayRateRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedWeekStart, setSelectedWeekStart] = useState(currentPayWeek.startIso);
  const [selectedState, setSelectedState] = useState<AccountsTimesheetStateFilter | null>(
    null
  );
  const [workerQuery, setWorkerQuery] = useState("");
  const [projects, setProjects] = useState(() => getCachedProjects());
  const [detailTarget, setDetailTarget] = useState<AccountsTimesheetRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AccountsTimesheetRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedTimesheetIds, setSelectedTimesheetIds] = useState<string[]>([]);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [bulkChecking, setBulkChecking] = useState(false);
  const [sortColumn, setSortColumn] = useState<TimesheetSortColumn | null>(null);
  const [sortDirection, setSortDirection] = useState<TimesheetSortDirection | null>(
    null
  );
  const masterCheckboxRef = useRef<HTMLInputElement>(null);

  const { toast, showError, showSuccess, dismissToast } = useFormToast();

  const loadRows = useCallback(async () => {
    setLoading(true);
    const [data, rulesResult, projectList, leaveData] = await Promise.all([
      fetchAccountsTimesheets(),
      fetchPayRatesAndRules(),
      fetchProjects(),
      fetchLeaveRequestsNormalized(),
    ]);
    setRows(data);
    setLeaveRequests(leaveData);
    setPayRules(rulesResult.rules);
    setProjects(projectList.length > 0 ? projectList : getCachedProjects());
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  const selectedWeek = useMemo(
    () =>
      payWeekOptions.find((option) => option.startIso === selectedWeekStart) ??
      resolvePayWeekOption(selectedWeekStart),
    [payWeekOptions, selectedWeekStart]
  );

  const viewingCurrentPayWeek = isCurrentPayWeek(
    selectedWeek.startIso,
    selectedWeek.endIso
  );

  const goToPreviousPayWeek = () => {
    setSelectedWeekStart((current) => shiftPayWeekStart(current, -1));
  };

  const goToNextPayWeek = () => {
    setSelectedWeekStart((current) => shiftPayWeekStart(current, 1));
  };

  const goToCurrentPayWeek = () => {
    setSelectedWeekStart(currentPayWeek.startIso);
  };

  const projectById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects]
  );

  const filteredRows = useMemo(() => {
    let list = mergeAdvanceLeaveRequestsIntoTimesheets(
      rows,
      leaveRequests,
      selectedWeek.startIso,
      selectedWeek.endIso
    );

    list = list.filter((row) =>
      isDateInPayWeek(row.work_date, selectedWeek.startIso, selectedWeek.endIso)
    );

    list = filterAccountsTimesheetsByState(list, selectedState, projectById);
    const query = workerQuery.trim();
    if (!query) return list;
    return list.filter((row) => timesheetRowMatchesWorkerQuery(row, query));
  }, [rows, leaveRequests, selectedWeek, selectedState, projectById, workerQuery]);

  const tableRows = useMemo<TimesheetTableRow[]>(
    () =>
      filteredRows.map((row) => ({
        ...row,
        displayTotals: resolveTimesheetDisplayTotals(row),
        lineBreakdown: resolveTimesheetLineBreakdown(row, payRules),
      })),
    [filteredRows, payRules]
  );

  const filteredSummary = useMemo(() => {
    const hours = tableRows.reduce(
      (sum, row) => sum + (Number(row.displayTotals.dailyTotalHours) || 0),
      0
    );
    return {
      count: tableRows.length,
      hours: Math.round(hours * 100) / 100,
    };
  }, [tableRows]);

  const sortedRows = useMemo(() => {
    if (!sortColumn || !sortDirection) {
      return tableRows;
    }

    return [...tableRows].sort((left, right) =>
      compareTimesheetRows(left, right, sortColumn, sortDirection)
    );
  }, [tableRows, sortColumn, sortDirection]);

  const handleSort = (column: TimesheetSortColumn) => {
    if (sortColumn !== column) {
      setSortColumn(column);
      setSortDirection("asc");
      return;
    }

    if (sortDirection === "asc") {
      setSortDirection("desc");
      return;
    }

    setSortColumn(null);
    setSortDirection(null);
  };

  const selectableFilteredRows = useMemo(
    () => filteredRows.filter(isTimesheetSelectable),
    [filteredRows]
  );

  const selectableFilteredIds = useMemo(
    () => selectableFilteredRows.map((row) => row.id),
    [selectableFilteredRows]
  );

  const selectedVisibleCount = useMemo(
    () => selectedTimesheetIds.filter((id) => selectableFilteredIds.includes(id)).length,
    [selectedTimesheetIds, selectableFilteredIds]
  );

  const allSelectableSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => selectedTimesheetIds.includes(id));

  const someSelectableSelected =
    selectableFilteredIds.some((id) => selectedTimesheetIds.includes(id)) &&
    !allSelectableSelected;

  useEffect(() => {
    if (masterCheckboxRef.current) {
      masterCheckboxRef.current.indeterminate = someSelectableSelected;
    }
  }, [someSelectableSelected]);

  useEffect(() => {
    setSelectedTimesheetIds((current) =>
      current.filter((id) => selectableFilteredIds.includes(id))
    );
  }, [selectableFilteredIds]);

  const selectState = (state: AccountsTimesheetStateFilter | null) => {
    setSelectedState(state);
  };

  const requestDeleteTimesheet = (row: AccountsTimesheetRow) => {
    if (readOnly || deleting) return;
    setDeleteError(null);
    setDeleteTarget(row);
  };

  const confirmDeleteTimesheet = async () => {
    if (!deleteTarget || deleting || readOnly) return;
    const target = deleteTarget;
    setDeleting(true);
    setDeleteError(null);

    try {
      const headers = await browserAuthHeaders();
      const response = await fetch(
        `/api/accounts/timesheets/${encodeURIComponent(target.id)}`,
        {
          method: "DELETE",
          credentials: "same-origin",
          headers,
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        const message = payload?.error?.trim() || "Failed to delete timesheet.";
        setDeleteError(message);
        showError(message);
        return;
      }

      const removedLeaveRequestId = target.leave_request_id?.trim() || "";
      setRows((current) => current.filter((row) => row.id !== target.id));
      if (removedLeaveRequestId) {
        setLeaveRequests((current) =>
          current.filter((request) => request.id !== removedLeaveRequestId)
        );
      }
      setSelectedTimesheetIds((current) => current.filter((id) => id !== target.id));
      setDetailTarget((current) => (current?.id === target.id ? null : current));
      setDeleteTarget(null);
      const successMessage = `Deleted timesheet for ${target.worker_name} on ${formatTimesheetDatePeriod(target.work_date)}.`;
      setMessage(successMessage);
      showSuccess(successMessage);
      await loadRows();
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Failed to delete timesheet.";
      setDeleteError(message);
      showError(message);
    } finally {
      setDeleting(false);
    }
  };

  const toggleTimesheetSelection = (timesheetId: string) => {
    setSelectedTimesheetIds((current) =>
      current.includes(timesheetId)
        ? current.filter((id) => id !== timesheetId)
        : [...current, timesheetId]
    );
  };

  const toggleAllVisibleSelectable = () => {
    if (allSelectableSelected) {
      setSelectedTimesheetIds((current) =>
        current.filter((id) => !selectableFilteredIds.includes(id))
      );
      return;
    }

    setSelectedTimesheetIds((current) => [
      ...new Set([...current, ...selectableFilteredIds]),
    ]);
  };

  const clearSelection = () => {
    setSelectedTimesheetIds([]);
  };

  const handleMarkChecked = async () => {
    const idsToCheck = selectedTimesheetIds.filter((id) =>
      selectableFilteredIds.includes(id)
    );

    if (idsToCheck.length === 0) {
      showError("Select at least one timesheet to mark as checked.");
      return;
    }

    setBulkChecking(true);
    let result = await checkTimesheets(idsToCheck);
    if (result.error) {
      const fallback = await checkAccountsTimesheets(idsToCheck);
      if (!fallback.error) {
        result = fallback;
      }
    }
    setBulkChecking(false);

    if (result.error) {
      showError(result.error);
      return;
    }

    const checkedCount = result.updated || idsToCheck.length;
    const now = new Date().toISOString();
    setRows((current) =>
      current.map((row) =>
        idsToCheck.includes(row.id)
          ? { ...row, is_checked: true, checked_at: now }
          : row
      )
    );
    showSuccess(
      `Marked ${checkedCount} timesheet${checkedCount === 1 ? "" : "s"} as checked.`
    );
    await loadRows();
  };

  const handleBulkApprove = async () => {
    const idsToApprove = selectedTimesheetIds.filter((id) => {
      const row = filteredRows.find((item) => item.id === id);
      return row ? !isTimesheetApproved(row.status) : false;
    });

    if (idsToApprove.length === 0) {
      showError("No pending timesheets selected for approval.");
      setBulkConfirmOpen(false);
      return;
    }

    setBulkApproving(true);

    const approvedBy = adminConsole?.adminWorkerId ?? null;
    const result = await approveAccountsTimesheets(idsToApprove, approvedBy);

    setBulkApproving(false);
    setBulkConfirmOpen(false);

    if (result.error) {
      showError(result.error);
      return;
    }

    const approvedCount = result.updated || idsToApprove.length;
    showSuccess(`Successfully approved ${approvedCount} timesheet${approvedCount === 1 ? "" : "s"}.`);
    setSelectedTimesheetIds([]);
    await loadRows();
  };

  const handleTimesheetSaved = (updated: AccountsTimesheetRow) => {
    setRows((current) =>
      current.map((row) => (row.id === updated.id ? updated : row))
    );
    setDetailTarget(null);
    showSuccess("Timesheet updated successfully");
    void loadRows();
  };

  const handleExport = async () => {
    try {
      const exportRows = filterAccountsTimesheetsByState(
        sortedRows,
        selectedState,
        projectById
      );

      if (exportRows.length === 0) {
        showError(
          selectedState
            ? `No timesheets available to export for ${selectedState} this pay week.`
            : "No timesheets available to export for this pay week."
        );
        return;
      }

      const result = await downloadPayrollTimesheetCsv(exportRows, payRules, {
        filename: buildPayrollExportFilename(exportRows, selectedState),
        projects,
        state: selectedState,
      });

      if (result.error) {
        showError(result.error);
        setMessage(null);
        return;
      }

      const successMessage = selectedState
        ? `Exported ${exportRows.length} timesheet row(s) for ${selectedState}.`
        : `Exported ${exportRows.length} timesheet row(s).`;
      setMessage(successMessage);
      showSuccess(successMessage);
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : "Failed to export timesheets.";
      showError(message);
      setMessage(null);
    }
  };

  return (
    <div className="space-y-4">
      <AccountsNav />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            Accounts <span className="text-orange-500">Timesheets</span>
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Review worker timesheets by Wed–Tue pay week
            {readOnly ? " (read-only)." : " and export payroll data."}
          </p>
        </div>
        {!readOnly ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCsvImportOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-orange-300 bg-white px-4 py-2 text-sm font-semibold text-orange-700 hover:bg-orange-50"
            >
              <Upload className="h-4 w-4" />
              Import CSV
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={sortedRows.length === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Export Timesheets
            </button>
          </div>
        ) : null}
      </div>

      {message ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {message}
        </p>
      ) : null}

      {!readOnly && selectedVisibleCount > 0 ? (
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 shadow-sm">
          <span className="inline-flex items-center rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-900 ring-1 ring-inset ring-emerald-200">
            {selectedVisibleCount} Timesheet{selectedVisibleCount === 1 ? "" : "s"} Selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleMarkChecked()}
              disabled={bulkChecking || bulkApproving || selectedVisibleCount === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
            >
              {bulkChecking ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4 text-green-500" />
              )}
              Mark as Checked
            </button>
            <button
              type="button"
              onClick={() => setBulkConfirmOpen(true)}
              disabled={bulkChecking || bulkApproving}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              Approve Selected
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <X className="h-4 w-4" />
              Deselect All
            </button>
          </div>
        </div>
      ) : null}

      <div className={cn(cardClass, "space-y-4 p-4")}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[240px] flex-1">
            <p className={labelClass}>Pay Week (Wed–Tue)</p>
            <p className="mt-1 text-base font-semibold text-slate-900">
              {selectedWeek.label}
              {viewingCurrentPayWeek ? (
                <span className="ml-2 text-sm font-medium text-blue-700">Current</span>
              ) : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={goToPreviousPayWeek}
              aria-label="Previous pay week"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={goToCurrentPayWeek}
              disabled={viewingCurrentPayWeek}
              className={cn(
                "rounded-lg px-4 py-2 text-sm font-semibold transition",
                viewingCurrentPayWeek
                  ? "cursor-default bg-blue-600 text-white opacity-80"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              )}
            >
              Current Week
            </button>
            <button
              type="button"
              onClick={goToNextPayWeek}
              aria-label="Next pay week"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          <div className="min-w-[260px] flex-1">
            <label htmlFor="pay-week-select" className={labelClass}>
              Jump to Week
            </label>
            <select
              id="pay-week-select"
              value={selectedWeekStart}
              onChange={(event) => setSelectedWeekStart(event.target.value)}
              className={inputClass}
            >
              {payWeekOptions.map((option) => (
                <option key={option.startIso} value={option.startIso}>
                  {option.label}
                  {isCurrentPayWeek(option.startIso, option.endIso) ? " (Current)" : ""}
                  {option.startIso > currentPayWeek.startIso ? " (Upcoming)" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0 flex-1">
            <p className={labelClass}>State</p>
            <div className="mt-1 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => selectState(null)}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset",
                  selectedState === null
                    ? "bg-orange-100 text-orange-800 ring-orange-200"
                    : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"
                )}
              >
                All States
              </button>
              {ACCOUNTS_TIMESHEET_STATE_OPTIONS.map((state) => (
                <button
                  key={state}
                  type="button"
                  onClick={() => selectState(state)}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset",
                    selectedState === state
                      ? "bg-orange-100 text-orange-800 ring-orange-200"
                      : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"
                  )}
                >
                  {state}
                </button>
              ))}
            </div>
          </div>

          <div className="w-full min-w-[220px] sm:w-72">
            <label htmlFor="accounts-timesheet-worker-search" className={labelClass}>
              Worker
            </label>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="accounts-timesheet-worker-search"
                type="text"
                value={workerQuery}
                onChange={(event) => setWorkerQuery(event.target.value)}
                placeholder="Search worker name..."
                autoComplete="off"
                className={cn(inputClass, "pl-9", workerQuery ? "pr-20" : "")}
              />
              {workerQuery ? (
                <button
                  type="button"
                  onClick={() => setWorkerQuery("")}
                  aria-label="Clear worker search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1.5 text-sm font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  Clear ×
                </button>
              ) : null}
            </div>
          </div>
        </div>

        <p className="text-sm text-slate-600">
          <span className="font-semibold text-slate-900">{filteredSummary.count}</span>
          {filteredSummary.count === 1 ? " entry" : " entries"}
          {" · "}
          <span className="font-semibold text-slate-900">
            {formatTimesheetHours(filteredSummary.hours)}
          </span>
          {" total hours"}
        </p>
      </div>

      <div className={cn(cardClass, "overflow-hidden")}>
        {loading ? (
          <div className="flex items-center gap-2 px-4 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
            Loading timesheets…
          </div>
        ) : filteredRows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-slate-500">
            {workerQuery.trim()
              ? `No timesheet entries match “${workerQuery.trim()}” for this week${
                  selectedState ? ` in ${selectedState}` : ""
                }.`
              : "No timesheets match the selected filters."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-[1080px] w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  {!readOnly ? (
                    <th className="w-10 px-3 py-3">
                      <input
                        ref={masterCheckboxRef}
                        type="checkbox"
                        checked={allSelectableSelected}
                        onChange={toggleAllVisibleSelectable}
                        disabled={selectableFilteredIds.length === 0}
                        aria-label="Select all visible timesheets"
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-40"
                      />
                    </th>
                  ) : null}
                  <SortableTimesheetHeader
                    label="Worker"
                    column="worker"
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                  />
                  <SortableTimesheetHeader
                    label="Timesheet Date"
                    column="date"
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                  />
                  <SortableTimesheetHeader
                    label="Daily Entries"
                    column="lineItems"
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                  />
                  <SortableTimesheetHeader
                    label="Work Total"
                    column="workTotal"
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                  />
                  <SortableTimesheetHeader
                    label="Break Total"
                    column="breakTotal"
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                  />
                  <SortableTimesheetHeader
                    label="Daily Total"
                    column="dailyTotal"
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                  />
                  <th className="px-3 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Checked
                  </th>
                  <SortableTimesheetHeader
                    label="Approved"
                    column="status"
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                  />
                  <th className="px-3 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedRows.map((row) => {
                  const statusMeta = resolveTimesheetStatusDisplay(row);
                  const selectable = isTimesheetSelectable(row);
                  const isSelected = selectedTimesheetIds.includes(row.id);
                  const leaveDisplay = resolveLeaveTimesheetDisplay(row);
                  const { workHours, breakHours, dailyTotalHours } = row.displayTotals;
                  const { lineBreakdown } = row;

                  return (
                    <tr
                      key={row.id}
                      className={cn(
                        "hover:bg-slate-50/80",
                        isSelected && "bg-emerald-50/50"
                      )}
                    >
                      {!readOnly ? (
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={!selectable}
                            onChange={() => toggleTimesheetSelection(row.id)}
                            aria-label={`Select timesheet for ${row.worker_name}`}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                          />
                        </td>
                      ) : null}
                      <td className="px-3 py-3 font-medium text-slate-900">
                        {row.worker_name}
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{formatTimesheetDatePeriod(row.work_date)}</span>
                          {leaveDisplay ? (
                            <TimesheetLeaveEntryBadge
                              label={leaveDisplay.label}
                              badgeClass={leaveDisplay.badgeClass}
                            />
                          ) : null}
                          {isAdvanceTimesheetDate(row.work_date) ? (
                            <TimesheetAdvanceEntryBadge />
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        <div className="space-y-1">
                          {lineBreakdown.items.length > 0 ? (
                            lineBreakdown.items.map((item) => (
                              <div key={`${row.id}-${item.category}-${item.label}`} className="text-xs">
                                <span className="font-medium text-slate-800">
                                  {formatTimesheetHours(item.hours)} {item.label}
                                </span>
                                {item.amount > 0 && !readOnly ? (
                                  <span className="text-slate-500">
                                    {" "}
                                    · {formatTimesheetLineBreakdownAmount(item.amount)}
                                  </span>
                                ) : null}
                              </div>
                            ))
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        {leaveDisplay ? (
                          <span className="font-medium text-slate-800">
                            {formatTimesheetHours(
                              workHours > 0 ? workHours : dailyTotalHours
                            )}
                          </span>
                        ) : (
                          formatTimesheetHours(workHours)
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        {formatTimesheetHours(
                          Number.isFinite(Number(breakHours))
                            ? Number(breakHours)
                            : 0
                        )}
                      </td>
                      <td className="px-3 py-3 font-semibold text-slate-900">
                        {formatTimesheetHours(dailyTotalHours)}
                      </td>
                      <td className="px-3 py-3">
                        {row.is_checked ? (
                          <Check
                            className="h-5 w-5 text-green-500"
                            aria-label="Checked"
                          />
                        ) : (
                          <span className="sr-only">Not checked</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold",
                            statusMeta.badgeClass
                          )}
                        >
                          {statusMeta.label}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDetailTarget(row)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            View/Edit Timesheet
                          </button>
                          {!readOnly ? (
                            <button
                              type="button"
                              onClick={() => requestDeleteTimesheet(row)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {!readOnly && bulkConfirmOpen ? (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => !bulkApproving && setBulkConfirmOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-slate-900">Approve timesheets</h3>
            <p className="mt-2 text-sm text-slate-600">
              Approve {selectedVisibleCount} timesheet{selectedVisibleCount === 1 ? "" : "s"}?
              Approved rows will be marked with an Approved status badge.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkConfirmOpen(false)}
                disabled={bulkApproving}
                className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleBulkApprove()}
                disabled={bulkApproving}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {bulkApproving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Approve {selectedVisibleCount}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteTarget ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => {
            if (!deleting) {
              setDeleteTarget(null);
              setDeleteError(null);
            }
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-timesheet-title"
          >
            <h3 id="delete-timesheet-title" className="text-lg font-bold text-slate-900">
              Delete timesheet
            </h3>
            <p className="mt-2 text-sm text-slate-700">
              <span className="font-semibold">{deleteTarget.worker_name}</span>
              {" · "}
              {formatTimesheetDatePeriod(deleteTarget.work_date)}
            </p>
            <p className="mt-3 text-sm text-slate-600">
              Are you sure you want to delete this timesheet entry? This action cannot be undone.
            </p>
            {deleteError ? (
              <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {deleteError}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
                disabled={deleting}
                className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteTimesheet()}
                disabled={deleting}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {detailTarget ? (
        <AccountsTimesheetEditModal
          timesheet={detailTarget}
          payRules={payRules}
          readOnly={readOnly}
          onClose={() => setDetailTarget(null)}
          onSaved={handleTimesheetSaved}
          onError={showError}
        />
      ) : null}

      <AccountsTimesheetCsvImportModal
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        onImported={(summary) => {
          setMessage(summary);
          showSuccess(summary);
          void loadRows();
        }}
      />

      {toast ? (
        <Toast
          message={toast.message}
          variant={toast.variant}
          onDismiss={dismissToast}
        />
      ) : null}
    </div>
  );
}
