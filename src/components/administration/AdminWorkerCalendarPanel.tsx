"use client";

import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import CompanyCalendarHolidaysPanel from "@/components/administration/CompanyCalendarHolidaysPanel";
import ProjectMultiSelect from "@/components/administration/ProjectMultiSelect";
import { CalendarSkeleton } from "@/components/ui/RouteLoadingFallback";
import type { Worker, WorkerVoc } from "@/lib/supabase";
import { fetchProjects, getCachedProjects, type DbProject } from "@/lib/project-resolver";
import { resolveProjectFilterState } from "@/lib/worker-calendar-grid";
import {
  WORKER_STATE_REGION_OPTIONS,
  type WorkerStateRegion,
} from "@/lib/worker-state-region";
import { primeWorkerCalendarEventsSchema } from "@/lib/worker-calendar-events";
import { cardClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

const FullWorkerCalendarView = lazy(
  () => import("@/components/administration/FullWorkerCalendarView")
);

type LeaveManagementTab = "calendar" | "holidays";
type CalendarStateFilter = "ALL" | WorkerStateRegion;

const STATE_FILTER_OPTIONS: CalendarStateFilter[] = [
  "ALL",
  ...WORKER_STATE_REGION_OPTIONS,
];

interface AdminWorkerCalendarPanelProps {
  workers: Worker[];
  workerVocs: WorkerVoc[];
  loading: boolean;
  onRefresh: () => void;
}

function projectMatchesStateFilter(
  project: DbProject,
  stateFilter: CalendarStateFilter
): boolean {
  if (stateFilter === "ALL") return true;
  const resolved = resolveProjectFilterState(project)?.trim().toUpperCase() ?? null;
  return resolved === stateFilter;
}

export default function AdminWorkerCalendarPanel({
  workers,
  workerVocs,
  loading,
  onRefresh,
}: AdminWorkerCalendarPanelProps) {
  const [projects, setProjects] = useState<DbProject[]>(() => getCachedProjects());
  const [selectedState, setSelectedState] = useState<CalendarStateFilter>("ALL");
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [refreshToken, setRefreshToken] = useState(0);
  const [tab, setTab] = useState<LeaveManagementTab>("calendar");

  useEffect(() => {
    void primeWorkerCalendarEventsSchema();
    fetchProjects().then((list) => {
      setProjects(list);
      setSelectedProjectIds(list.map((project) => project.id));
    });
  }, []);

  const projectsForState = useMemo(
    () => projects.filter((project) => projectMatchesStateFilter(project, selectedState)),
    [projects, selectedState]
  );

  const handleStateChange = (nextState: CalendarStateFilter) => {
    setSelectedState(nextState);
    if (nextState === "ALL") {
      setSelectedProjectIds(projects.map((project) => project.id));
      return;
    }
    const nextProjects = projects.filter((project) =>
      projectMatchesStateFilter(project, nextState)
    );
    setSelectedProjectIds((current) => {
      const allowed = new Set(nextProjects.map((project) => project.id));
      const retained = current.filter((id) => allowed.has(id));
      // If nothing valid remains (or previous selection was "all"), select all in-state.
      if (retained.length === 0) {
        return nextProjects.map((project) => project.id);
      }
      return retained;
    });
  };

  /**
   * Empty filterProjectIds means "all projects" in the calendar grid.
   * When a state is active we must always pass explicit project IDs so NSW/etc.
   * rows stay out of an ACT-only view.
   */
  const effectiveFilter = useMemo(() => {
    if (selectedState !== "ALL") {
      const stateIds = projectsForState.map((project) => project.id);
      if (stateIds.length === 0) {
        return ["__no_matching_projects__"];
      }
      const selectedInState = selectedProjectIds.filter((id) =>
        stateIds.includes(id)
      );
      if (selectedInState.length === 0) {
        return stateIds;
      }
      return selectedInState;
    }

    if (selectedProjectIds.length === 0) return [];
    if (selectedProjectIds.length === projects.length) return [];
    return selectedProjectIds;
  }, [selectedState, projectsForState, selectedProjectIds, projects.length]);

  const handleCalendarSaved = () => {
    setRefreshToken((token) => token + 1);
    onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setTab("calendar")}
          className={cn(
            "rounded-lg px-3 py-2 text-sm font-semibold",
            tab === "calendar"
              ? "bg-orange-500 text-white"
              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          )}
        >
          Worker Calendar
        </button>
        <button
          type="button"
          onClick={() => setTab("holidays")}
          className={cn(
            "rounded-lg px-3 py-2 text-sm font-semibold",
            tab === "holidays"
              ? "bg-orange-500 text-white"
              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          )}
        >
          Company Calendar & Holidays
        </button>
      </div>

      {tab === "holidays" ? (
        <CompanyCalendarHolidaysPanel />
      ) : (
        <>
          <div className={cn(cardClass, "p-4")}>
            <p className={labelClass}>State</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Filter the calendar and project list by state or region.
            </p>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="State filter">
              {STATE_FILTER_OPTIONS.map((option) => {
                const selected = selectedState === option;
                const label = option === "ALL" ? "All States" : option;
                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => handleStateChange(option)}
                    aria-pressed={selected}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                      selected
                        ? "border-orange-300 bg-orange-50 text-orange-800"
                        : "border-slate-200 bg-white text-slate-700 hover:border-orange-200"
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <ProjectMultiSelect
            projects={projectsForState}
            selectedProjectIds={selectedProjectIds.filter((id) =>
              projectsForState.some((project) => project.id === id)
            )}
            onChange={setSelectedProjectIds}
            description={
              selectedState === "ALL"
                ? "Select one or more projects to filter the calendar timeline."
                : `Projects in ${selectedState}. Select one or more to narrow the calendar.`
            }
          />

          <Suspense fallback={<CalendarSkeleton label="Loading full worker calendar…" />}>
            <FullWorkerCalendarView
              workers={workers}
              workerVocs={workerVocs}
              loading={loading}
              onRefresh={handleCalendarSaved}
              filterProjectIds={effectiveFilter}
              refreshToken={refreshToken}
            />
          </Suspense>
        </>
      )}
    </div>
  );
}
