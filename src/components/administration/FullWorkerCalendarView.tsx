"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import WorkerProjectScheduler from "@/components/workers/WorkerProjectScheduler";
import AddOtherLeaveModal from "@/components/administration/AddOtherLeaveModal";
import CalendarExpandShell from "@/components/administration/CalendarExpandShell";
import type { Worker, WorkerScheduleEntry, WorkerVoc } from "@/lib/supabase";
import { fetchProjects, getCachedProjects, type DbProject } from "@/lib/project-resolver";
import {
  buildDatedWorkerAssignmentMap,
  buildWorkerProjectMap,
  fetchProjectWorkerAssignments,
} from "@/lib/project-assignments";
import { subscribeLeaveRequestsUpdated } from "@/lib/leave-events";
import { fetchLeaveRequestsForCalendarRange } from "@/lib/leave-requests";
import type { LeaveRequest } from "@/lib/supabase";
import { assignBulkApprovedLeaveAction } from "@/app/actions/bulk-approved-leave";
import type { BulkApprovedLeaveInput } from "@/lib/bulk-approved-leave";
import {
  fetchWorkerCalendarEvents,
  primeWorkerCalendarEventsSchema,
  type WorkerCalendarEvent,
} from "@/lib/worker-calendar-events";
import { fetchWorkers, fetchWorkerSchedules } from "@/lib/supabase";
import type {
  WorkerDatedAssignmentMap,
  WorkerProjectMap,
} from "@/lib/worker-calendar-grid";
import {
  formatDateOnly,
  getCalendarRangeEnd,
  getCalendarRangeStart,
  getDefaultCalendarAnchor,
} from "@/lib/scheduler-utils";

export interface FullWorkerCalendarViewProps {
  workers: Worker[];
  workerVocs: WorkerVoc[];
  loading: boolean;
  onRefresh: () => void;
  filterProjectIds?: string[];
  refreshToken?: number;
}

export default function FullWorkerCalendarView({
  workers,
  workerVocs,
  loading,
  onRefresh,
  filterProjectIds = [],
  refreshToken = 0,
}: FullWorkerCalendarViewProps) {
  const [projects, setProjects] = useState<DbProject[]>(() => getCachedProjects());
  const [workerProjectMap, setWorkerProjectMap] = useState<WorkerProjectMap>(
    () => new Map()
  );
  const [datedWorkerAssignments, setDatedWorkerAssignments] =
    useState<WorkerDatedAssignmentMap>(() => new Map());
  const [calendarEvents, setCalendarEvents] = useState<WorkerCalendarEvent[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [pendingLeaveRequests, setPendingLeaveRequests] = useState<LeaveRequest[]>([]);
  const [schedules, setSchedules] = useState<WorkerScheduleEntry[]>([]);
  const [calendarWorkers, setCalendarWorkers] = useState<Worker[]>(workers);
  const calendarAnchor = useMemo(() => getDefaultCalendarAnchor(), []);
  const [rangeStart, setRangeStart] = useState(() =>
    getCalendarRangeStart(calendarAnchor)
  );
  const [rangeEnd, setRangeEnd] = useState(() => getCalendarRangeEnd(calendarAnchor));
  const [showBulkLeave, setShowBulkLeave] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const rangeStartIso = formatDateOnly(rangeStart);
  const rangeEndIso = formatDateOnly(rangeEnd);

  const handleCalendarRangeChange = useCallback((start: Date, end: Date) => {
    setRangeStart(start);
    setRangeEnd(end);
  }, []);

  const [calendarLoading, setCalendarLoading] = useState(true);
  const [staticReady, setStaticReady] = useState(false);
  const workersFallbackRef = useRef(workers);
  workersFallbackRef.current = workers;

  const loadStaticCalendarData = useCallback(async () => {
    try {
      await primeWorkerCalendarEventsSchema();
      const [allWorkers, projectRows, projectList] = await Promise.all([
        fetchWorkers(),
        fetchProjectWorkerAssignments(),
        fetchProjects(),
      ]);

      const assignmentMap = buildWorkerProjectMap(projectRows);
      const datedMap = buildDatedWorkerAssignmentMap(projectRows);

      setCalendarWorkers((current) => {
        if (allWorkers.length > 0) return allWorkers;
        if (current.length > 0) return current;
        return workersFallbackRef.current;
      });
      setProjects(projectList);
      setWorkerProjectMap(assignmentMap);
      setDatedWorkerAssignments(datedMap);
      setStaticReady(true);
    } catch (error) {
      console.warn(
        "[FullWorkerCalendar] loadStaticCalendarData failed:",
        error
      );
      setWorkerProjectMap(new Map());
      setDatedWorkerAssignments(new Map());
      setStaticReady(true);
    }
  }, []);

  const loadRangeCalendarData = useCallback(async () => {
    if (!rangeStartIso || !rangeEndIso) return;

    setCalendarLoading(true);
    try {
      const [scheduleData, leaveData, eventData] = await Promise.all([
        fetchWorkerSchedules(rangeStartIso, rangeEndIso),
        fetchLeaveRequestsForCalendarRange(rangeStartIso, rangeEndIso),
        fetchWorkerCalendarEvents(rangeStartIso, rangeEndIso),
      ]);

      const leaveRows = leaveData ?? [];
      setSchedules(scheduleData ?? []);
      setLeaveRequests(leaveRows);
      setPendingLeaveRequests(
        leaveRows.filter((row) =>
          String(row.status ?? "")
            .trim()
            .toLowerCase() === "pending"
        )
      );
      setCalendarEvents(eventData ?? []);
    } catch (error) {
      console.warn(
        "[FullWorkerCalendar] loadRangeCalendarData failed; using empty fallback.",
        error
      );
      setCalendarEvents([]);
      setLeaveRequests([]);
      setPendingLeaveRequests([]);
      setSchedules([]);
    } finally {
      setCalendarLoading(false);
    }
  }, [rangeStartIso, rangeEndIso]);

  const loadCalendarData = useCallback(async () => {
    await loadStaticCalendarData();
    await loadRangeCalendarData();
  }, [loadStaticCalendarData, loadRangeCalendarData]);

  useEffect(() => {
    void loadStaticCalendarData();
  }, [loadStaticCalendarData, refreshToken]);

  useEffect(() => {
    if (!staticReady) return;
    void loadRangeCalendarData();
  }, [staticReady, loadRangeCalendarData, refreshToken]);

  useEffect(() => {
    setCalendarWorkers((current) => {
      if (workers.length === 0) return current;
      if (current.length === 0) return workers;
      const byId = new Map(current.map((worker) => [worker.id, worker]));
      for (const worker of workers) {
        if (!byId.has(worker.id)) byId.set(worker.id, worker);
      }
      return [...byId.values()];
    });
  }, [workers]);

  useEffect(() => {
    return subscribeLeaveRequestsUpdated(() => {
      void loadRangeCalendarData();
    });
  }, [loadRangeCalendarData]);

  const handleAddBulkLeave = useCallback(
    async (input: BulkApprovedLeaveInput) => {
      const normalizedInput: BulkApprovedLeaveInput = {
        ...input,
        startDate: formatDateOnly(input.startDate),
        endDate: formatDateOnly(input.endDate),
        workers: input.workers
          .filter((worker) => worker?.id)
          .map((worker) => ({
            ...worker,
            id: String(worker.id).trim(),
          })),
      };

      try {
        const result = await assignBulkApprovedLeaveAction(normalizedInput);
        if (result.error && !(result.created > 0)) {
          console.error("Error saving bulk leave:", result.error);
          return result;
        }
        if (result.created > 0 || result.timesheetsCreated > 0 || result.rulesSaved > 0) {
          try {
            await loadCalendarData();
          } catch (refreshError) {
            console.warn("[FullWorkerCalendar] refresh after leave failed:", refreshError);
            return {
              ...result,
              warning:
                [
                  result.warning,
                  refreshError instanceof Error
                    ? `Leave saved but calendar refresh failed: ${refreshError.message}`
                    : "Leave saved but calendar refresh failed.",
                ]
                  .filter(Boolean)
                  .join(" · "),
            };
          }
        }
        return result;
      } catch (cause) {
        const message =
          cause instanceof Error
            ? cause.message
            : "Unexpected error while saving bulk leave.";
        console.error("Error saving bulk leave:", message);
        return {
          error: message,
          created: 0,
          timesheetsCreated: 0,
          leaveRequestsCreated: 0,
          rulesSaved: 0,
        };
      }
    },
    [loadCalendarData]
  );

  const handleCalendarSaved = async () => {
    await loadCalendarData();
    onRefresh();
  };

  return (
    <CalendarExpandShell
      expanded={expanded}
      onExpandedChange={setExpanded}
      title={
        <h1 className="text-3xl font-bold text-slate-900">
          Full Worker <span className="text-orange-500">Calendar</span>
        </h1>
      }
      subtitle="Worker allocations, RDO blocks, and leave across selected projects."
      toolbar={
        <button
          type="button"
          onClick={() => setShowBulkLeave(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-orange-600"
        >
          <Plus className="h-4 w-4" />
          Bulk Leave
        </button>
      }
    >
      <WorkerProjectScheduler
        workers={calendarWorkers.length > 0 ? calendarWorkers : workers}
        workerVocs={workerVocs}
        loading={loading || calendarLoading}
        onRefresh={() => void loadCalendarData()}
        filterProjectIds={filterProjectIds}
        title="Full Worker Calendar"
        subtitle="Worker allocations, RDO blocks, and leave across selected projects"
        adminCalendarMode
        enableDirectLeave
        hideTitle
        scrollMaxHeightClass={
          expanded ? "h-full min-h-0 flex-1" : undefined
        }
        workerProjectMap={workerProjectMap}
        datedWorkerAssignments={datedWorkerAssignments}
        calendarEvents={calendarEvents}
        leaveRequests={leaveRequests}
        pendingLeaveRequests={pendingLeaveRequests}
        schedules={schedules}
        projects={projects}
        calendarRangeStart={rangeStart}
        calendarRangeEnd={rangeEnd}
        onCalendarRangeChange={handleCalendarRangeChange}
        onReloadCalendar={loadCalendarData}
        onRefreshCalendar={loadCalendarData}
      />

      {showBulkLeave ? (
        <AddOtherLeaveModal
          workers={workers}
          onClose={() => setShowBulkLeave(false)}
          onSaved={() => void handleCalendarSaved()}
          onSubmit={handleAddBulkLeave}
        />
      ) : null}
    </CalendarExpandShell>
  );
}