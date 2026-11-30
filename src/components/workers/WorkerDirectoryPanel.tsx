"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import {
  Plus,
  AlertTriangle,
  Search,
  Upload,
  X,
} from "lucide-react";
import type { Worker, WorkerVoc } from "@/lib/supabase";
import {
  fetchAllWorkers,
  getWorkerAssignedProjectIds,
  isWorkerDeleted,
  isWorkerRevoked,
} from "@/lib/supabase";
import { requestWorkerRevokeAccess } from "@/lib/worker-revoke-client";
import { requestWorkerSoftDelete } from "@/lib/worker-delete-client";
import {
  applyUnassignedWorkerFields,
  requestWorkerUnassignAll,
} from "@/lib/worker-unassign-client";
import {
  loadAssignmentMaps,
  resolveWorkerAssignedProjectName,
  setWorkerProjectAssignments,
} from "@/lib/project-assignments";
import {
  fetchProjects,
  filterActiveProjects,
  getCachedProjects,
  type DbProject,
} from "@/lib/project-resolver";
import AutocompleteField from "@/components/ui/AutocompleteField";
import WorkerTagsCell from "@/components/workers/WorkerTagsCell";
import {
  fetchTags,
  fetchWorkerTagAssignments,
  groupTagsByWorker,
  type WorkerTag,
} from "@/lib/worker-tags";
import { WORKER_STATE_REGION_OPTIONS } from "@/lib/worker-state-region";
import AssignToProjectsModal from "@/components/organisation/AssignToProjectsModal";
import {
  getExpiryWarningText,
  getTicketBadgeLabel,
  getWorkerTicketStatus,
  isNonCompliant,
} from "@/lib/worker-compliance";
import { isCompanyEmployeeWorker } from "@/lib/worker-utils";
import {
  ACTIVE_WORKERS_EXCLUDED_EMAILS,
  isExcludedAccountEmail,
} from "@/lib/operational-account-exclusions";
import { groupVocsByWorker } from "@/lib/voc-utils";
import WorkerOnboardingModal from "./WorkerOnboardingModal";
import WorkerProfileView from "./WorkerProfileView";
import WorkerEditModal from "./WorkerEditModal";
import DeleteWorkerConfirmModal from "./DeleteWorkerConfirmModal";
import { WorkerRowActions } from "./WorkerRowActions";
import WorkerProfileAvatar from "@/components/ui/WorkerProfileAvatar";
import WorkerStateRegionBadge from "./WorkerStateRegionBadge";
import WorkerApprenticeBadge from "./WorkerApprenticeBadge";
import Toast from "@/components/ui/Toast";
import { useFormToast } from "@/hooks/useFormToast";
import {
  organisationRowDomId,
  scrollToOrganisationRow,
  shouldOpenDeepLinkModal,
  useOrganisationEntityDeepLink,
} from "@/hooks/useOrganisationEntityDeepLink";
import { cn } from "@/lib/utils";
import { inputClass, labelClass } from "@/lib/ui-classes";

type WorkerTabFilter = "Current" | "Revoked" | "Deleted" | "All";
type WorkerProfileTab = "basic" | "cards" | "inductions" | "financial";

const WORKER_LIST_PAGE_SIZE = 50;

interface WorkerDirectoryPanelProps {
  workers: Worker[];
  workerVocs: WorkerVoc[];
  loading: boolean;
  onRefresh: () => void;
  onWorkerUpdated?: (worker: Worker) => void;
  initialShowAdd?: boolean;
  hideFinancialFields?: boolean;
  canAssignPayRules?: boolean;
  canManageWorkerRoles?: boolean;
}

function TicketBadge({
  worker,
  vocs,
}: {
  worker: Worker;
  vocs: WorkerVoc[];
}) {
  const status = getWorkerTicketStatus(worker, vocs);
  const styles = {
    valid: "bg-emerald-100 text-emerald-800",
    expires_soon: "bg-amber-100 text-amber-800",
    expired: "bg-red-100 text-red-800",
    unknown: "bg-slate-100 text-slate-600",
  };
  return (
    <span className={cn("rounded px-2 py-1 text-xs font-bold", styles[status])}>
      {getTicketBadgeLabel(status)}
    </span>
  );
}

function WorkerStatusBadge({ worker }: { worker: Worker }) {
  if (isWorkerDeleted(worker)) {
    return (
      <span className="rounded bg-slate-800 px-2 py-1 text-xs font-bold text-white">
        Archived
      </span>
    );
  }

  if (isWorkerRevoked(worker)) {
    return (
      <span className="rounded bg-slate-200 px-2 py-1 text-xs font-bold text-slate-700">
        Revoked
      </span>
    );
  }

  const status = worker.status ?? "active";
  const map: Record<string, string> = {
    active: "bg-green-100 text-green-800",
    pending_induction: "bg-blue-100 text-blue-800",
    expired_ticket: "bg-red-100 text-red-800",
  };
  const completed = worker.onboarding_completed === true;
  const label =
    status === "expired_ticket"
      ? "Non-Compliant"
      : completed || status === "active"
        ? "Active"
        : status === "pending_induction"
          ? "Pending Induction"
          : "Active";
  const badgeClass =
    status === "expired_ticket"
      ? map.expired_ticket
      : completed || status === "active"
        ? map.active
        : map[status] ?? map.active;

  return (
    <span className={cn("rounded px-2 py-1 text-xs font-bold", badgeClass)}>
      {label}
    </span>
  );
}

const TAB_FILTERS: Array<{ id: WorkerTabFilter; label: string }> = [
  { id: "Current", label: "Active Workers" },
  { id: "Revoked", label: "Revoked Workers" },
  { id: "Deleted", label: "Deleted Workers" },
  { id: "All", label: "All" },
];

async function loadWorkerAuthSignInStatus(
  workers: Worker[]
): Promise<{
  lastSignInByWorkerId: Record<string, string | null>;
  syncedWorkerIds: string[];
}> {
  const entries = workers.map((worker) => ({
    workerId: worker.id,
    authUserId: worker.auth_user_id ?? null,
  }));

  if (entries.length === 0) {
    return { lastSignInByWorkerId: {}, syncedWorkerIds: [] };
  }

  const response = await fetch("/api/workers/auth-status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entries }),
  });

  const data = (await response.json()) as {
    lastSignInByWorkerId?: Record<string, string | null>;
    syncedWorkerIds?: string[];
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error ?? "Failed to load worker auth status.");
  }

  return {
    lastSignInByWorkerId: data.lastSignInByWorkerId ?? {},
    syncedWorkerIds: data.syncedWorkerIds ?? [],
  };
}

export default function WorkerDirectoryPanel({
  workers,
  workerVocs,
  loading,
  onRefresh,
  onWorkerUpdated,
  initialShowAdd = false,
  hideFinancialFields = false,
  canAssignPayRules = false,
  canManageWorkerRoles = false,
}: WorkerDirectoryPanelProps) {
  const { target, hasDeepLink, clearDeepLink } = useOrganisationEntityDeepLink();
  const deepLinkHandledRef = useRef<string | null>(null);
  const [workerList, setWorkerList] = useState<Worker[]>(workers);
  const [workerTab, setWorkerTab] = useState<WorkerTabFilter>("Current");
  const [showModal, setShowModal] = useState(initialShowAdd);
  const [selectedWorker, setSelectedWorker] = useState<Worker | null>(null);
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null);
  const [profileInitialTab, setProfileInitialTab] = useState<WorkerProfileTab>("basic");
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [assignWorker, setAssignWorker] = useState<Worker | null>(null);
  const [deleteWorker, setDeleteWorker] = useState<Worker | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [workerProjectMap, setWorkerProjectMap] = useState<Map<string, string[]>>(new Map());
  const [projects, setProjects] = useState<DbProject[]>(() => getCachedProjects());
  const [actionId, setActionId] = useState<string | null>(null);
  const [lastSignInByWorkerId, setLastSignInByWorkerId] = useState<
    Record<string, string | null>
  >({});
  const [searchQuery, setSearchQuery] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [projectFilterId, setProjectFilterId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(WORKER_LIST_PAGE_SIZE);
  const [allTags, setAllTags] = useState<WorkerTag[]>([]);
  const [tagsByWorker, setTagsByWorker] = useState<Map<string, WorkerTag[]>>(
    () => new Map()
  );
  const { toast, showError, showSuccess, dismissToast } = useFormToast();

  useEffect(() => {
    setWorkerList(workers);
  }, [workers]);

  useEffect(() => {
    let cancelled = false;
    void fetchAllWorkers({ includeDeleted: true }).then(({ workers: rows, error }) => {
      if (cancelled || error) return;
      setWorkerList(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [workers]);

  useEffect(() => {
    let cancelled = false;

    void loadWorkerAuthSignInStatus(workers)
      .then(({ lastSignInByWorkerId: statuses, syncedWorkerIds }) => {
        if (cancelled) return;

        setLastSignInByWorkerId(statuses);

        if (syncedWorkerIds.length > 0) {
          setWorkerList((current) =>
            current.map((worker) =>
              syncedWorkerIds.includes(worker.id)
                ? { ...worker, status: "active" }
                : worker
            )
          );
        }
      })
      .catch(() => {
        if (!cancelled) setLastSignInByWorkerId({});
      });

    return () => {
      cancelled = true;
    };
  }, [workers]);

  const loadAssignments = useCallback(async () => {
    await fetchProjects();
    setProjects(getCachedProjects());
    const { workerByProject } = await loadAssignmentMaps();
    setWorkerProjectMap(workerByProject);
  }, []);

  useEffect(() => {
    void loadAssignments();
  }, [loadAssignments, workers.length]);

  const loadWorkerTags = useCallback(async () => {
    const [{ tags }, { assignments }] = await Promise.all([
      fetchTags(),
      fetchWorkerTagAssignments(),
    ]);
    setAllTags(tags);
    setTagsByWorker(groupTagsByWorker(tags, assignments));
  }, []);

  useEffect(() => {
    void loadWorkerTags();
  }, [loadWorkerTags, workers.length]);

  const vocsByWorker = useMemo(
    () => groupVocsByWorker(workerVocs),
    [workerVocs]
  );

  const tabFilteredWorkers = useMemo(() => {
    return workerList.filter((w) => {
      if (!isCompanyEmployeeWorker(w)) return false;

      const deleted = isWorkerDeleted(w);
      const revoked = !deleted && isWorkerRevoked(w);

      if (workerTab === "Deleted") return deleted;
      if (workerTab === "Revoked") return revoked;
      if (workerTab === "Current") {
        if (isExcludedAccountEmail(w.email, ACTIVE_WORKERS_EXCLUDED_EMAILS)) {
          return false;
        }
        return !deleted && !revoked;
      }
      return true;
    });
  }, [workerList, workerTab]);

  const activeProjects = useMemo(
    () => filterActiveProjects(projects),
    [projects]
  );

  const projectFilterOptions = useMemo(
    () =>
      activeProjects.map((project) => ({
        id: project.id,
        label: project.name,
        description: [project.project_code, project.state].filter(Boolean).join(" · ") || undefined,
      })),
    [activeProjects]
  );

  const hasListFilters = Boolean(
    searchQuery.trim() || stateFilter || projectFilterId
  );

  const filteredWorkers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const selectedState = stateFilter.trim().toUpperCase();

    return tabFilteredWorkers.filter((item) => {
      if (selectedState) {
        const workerState = (item.state ?? "").trim().toUpperCase();
        if (workerState !== selectedState) return false;
      }

      if (projectFilterId) {
        const activeProjectIds = workerProjectMap.get(item.id) ?? [];
        if (!activeProjectIds.includes(projectFilterId)) return false;
      }

      if (!q) return true;

      const firstName = (item.first_name || "").toLowerCase();
      const lastName = (item.last_name || "").toLowerCase();
      const fullName = (item.full_name || "").toLowerCase();
      const workerName = (item.worker_name || "").toLowerCase();
      const email = (item.email || "").toLowerCase();
      const phone = (item.phone || "").toLowerCase();
      const tradeRole = (
        item.trade ||
        (item as Worker & { trade_role?: string | null }).trade_role ||
        ""
      ).toLowerCase();
      const role = (
        item.worker_type ||
        item.employment_type ||
        item.worker_category ||
        ""
      ).toLowerCase();
      const workerNumber = (
        item.worker_code ||
        (item as Worker & { worker_number?: string | null }).worker_number ||
        ""
      ).toLowerCase();

      return (
        firstName.includes(q) ||
        lastName.includes(q) ||
        fullName.includes(q) ||
        workerName.includes(q) ||
        email.includes(q) ||
        phone.includes(q) ||
        tradeRole.includes(q) ||
        role.includes(q) ||
        workerNumber.includes(q)
      );
    });
  }, [tabFilteredWorkers, searchQuery, stateFilter, projectFilterId, workerProjectMap]);

  useEffect(() => {
    setVisibleCount(WORKER_LIST_PAGE_SIZE);
  }, [searchQuery, stateFilter, projectFilterId, workerTab]);

  const visibleWorkers = useMemo(
    () => filteredWorkers.slice(0, visibleCount),
    [filteredWorkers, visibleCount]
  );
  const hasMoreWorkers = filteredWorkers.length > visibleCount;

  const clearListFilters = () => {
    setSearchQuery("");
    setStateFilter("");
    setProjectFilterId(null);
  };

  useEffect(() => {
    if (initialShowAdd) setShowModal(true);
  }, [initialShowAdd]);

  const patchWorker = (updated: Worker) => {
    setWorkerList((prev) =>
      prev.map((row) => (row.id === updated.id ? updated : row))
    );
    onWorkerUpdated?.(updated);
  };

  const handleRevokeToggle = async (worker: Worker) => {
    if (isWorkerDeleted(worker)) return;
    const revoked = !isWorkerRevoked(worker);
    const snapshot = worker;

    setActionId(worker.id);
    setWorkerList((prev) =>
      prev.map((row) =>
        row.id === worker.id
          ? {
              ...row,
              is_revoked: revoked,
              is_archived: revoked,
              status: revoked ? "Revoked" : "active",
              assigned_project_id: revoked ? null : row.assigned_project_id,
              assigned_project_name: revoked ? "Unassigned" : row.assigned_project_name,
              project_id: revoked ? null : row.project_id,
              project_name: revoked ? "Unassigned" : row.project_name,
              assigned_project_ids: revoked ? [] : row.assigned_project_ids,
            }
          : row
      )
    );

    const { error, message } = await requestWorkerRevokeAccess(worker.id, revoked);
    setActionId(null);

    if (error) {
      setWorkerList((prev) =>
        prev.map((row) => (row.id === worker.id ? snapshot : row))
      );
      showError(error);
      return;
    }

    if (revoked) {
      showSuccess(message ?? "Worker access successfully revoked.");
    } else {
      showSuccess(message ?? "Worker access restored.");
    }

    onWorkerUpdated?.({
      ...worker,
      is_revoked: revoked,
      is_archived: revoked,
      status: revoked ? "Revoked" : "active",
      assigned_project_id: revoked ? null : worker.assigned_project_id,
      assigned_project_name: revoked ? "Unassigned" : worker.assigned_project_name,
      project_id: revoked ? null : worker.project_id,
      project_name: revoked ? "Unassigned" : worker.project_name,
      assigned_project_ids: revoked ? [] : worker.assigned_project_ids,
    });
  };

  const handleUnassign = async (worker: Worker) => {
    const confirmed = window.confirm(
      `Unassign ${worker.full_name} from all projects? Historical timesheets stay on the previous projects.`
    );
    if (!confirmed) return;

    const snapshot = worker;
    const unassigned = applyUnassignedWorkerFields(worker);
    setActionId(worker.id);
    setWorkerList((prev) =>
      prev.map((row) => (row.id === worker.id ? { ...row, ...unassigned } : row))
    );

    const { error, message } = await requestWorkerUnassignAll(worker.id);
    setActionId(null);

    if (error) {
      setWorkerList((prev) =>
        prev.map((row) => (row.id === worker.id ? snapshot : row))
      );
      showError(error);
      return;
    }

    setWorkerProjectMap((prev) => {
      const next = new Map(prev);
      next.delete(worker.id);
      return next;
    });
    showSuccess(message ?? "Worker unassigned from all projects.");
    onWorkerUpdated?.(unassigned);
    await loadAssignments();
  };

  const handleConfirmDeleteWorker = async () => {
    if (!deleteWorker) return;
    setDeleting(true);
    const { error, message } = await requestWorkerSoftDelete(deleteWorker.id);
    setDeleting(false);

    if (error) {
      showError(error);
      return;
    }

    showSuccess(
      message ?? "Worker deleted. Historical records remain available in Admin Reports."
    );
    setDeleteWorker(null);
    if (selectedWorker?.id === deleteWorker.id) {
      closeWorkerProfile();
    }
    onRefresh();
  };

  const openWorkerProfile = (worker: Worker, tab: WorkerProfileTab = "basic") => {
    setProfileInitialTab(tab);
    setSelectedWorker(worker);
  };

  useEffect(() => {
    if (!hasDeepLink || !target.id || loading) return;

    const deepLinkKey = `${target.id}:${target.ticketId ?? ""}:${target.tab ?? ""}`;
    if (deepLinkHandledRef.current === deepLinkKey) return;

    const worker = workerList.find((row) => row?.id === target.id);
    if (!worker) {
      console.warn("Worker deep link: worker not found", target.id);
      showError("Item not found or has been removed.");
      deepLinkHandledRef.current = deepLinkKey;
      clearDeepLink();
      return;
    }

    deepLinkHandledRef.current = deepLinkKey;
    setHighlightId(worker.id);
    scrollToOrganisationRow(organisationRowDomId("worker", worker.id));

    if (!shouldOpenDeepLinkModal(target)) return;

    const tab =
      target.tab === "cards" ||
      target.tab === "basic" ||
      target.tab === "inductions" ||
      target.tab === "financial"
        ? target.tab
        : target.ticketId
          ? "cards"
          : "basic";

    openWorkerProfile(worker, tab);
  }, [clearDeepLink, hasDeepLink, loading, showError, target, workerList]);

  const closeWorkerProfile = () => {
    setSelectedWorker(null);
    setHighlightId(null);
    clearDeepLink();
  };

  if (selectedWorker) {
    return (
      <WorkerProfileView
        worker={selectedWorker}
        workers={workerList}
        initialVocs={vocsByWorker[selectedWorker.id] ?? []}
        projects={projects}
        initialTab={profileInitialTab}
        lastSignInAt={lastSignInByWorkerId[selectedWorker.id] ?? null}
        canAssignPayRules={canAssignPayRules}
        hideFinancialFields={hideFinancialFields}
        canManageWorkerRoles={canManageWorkerRoles}
        onBack={closeWorkerProfile}
        onWorkerUpdated={(updated) => {
          patchWorker(updated);
          setSelectedWorker(updated);
        }}
        onWorkerDeleted={() => {
          closeWorkerProfile();
          onRefresh();
        }}
      />
    );
  }

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-orange-500">Worker Directory</h1>
          <p className="text-sm text-slate-500">
            Organisation master directory · onboarding, certifications, project allocation
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/organisation/onboarding/bulk"
            className="flex items-center gap-2 rounded-lg border border-orange-200 bg-white px-4 py-2 font-semibold text-orange-700 hover:bg-orange-50"
          >
            <Upload className="h-5 w-5" /> Bulk CSV Import
          </Link>
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 font-semibold text-white hover:bg-orange-500"
          >
            <Plus className="h-5 w-5" /> Add Worker
          </button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {TAB_FILTERS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setWorkerTab(tab.id)}
            className={cn(
              "rounded-lg px-4 py-2 text-sm font-semibold transition",
              workerTab === tab.id
                ? "bg-orange-500 text-white shadow-sm"
                : "border border-slate-200 bg-white text-slate-600 hover:border-orange-300 hover:text-orange-600"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="mb-4 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_12rem_minmax(14rem,18rem)] lg:items-end">
        <div className="relative min-w-0">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search workers..."
            className={cn(inputClass, "w-full py-2.5 pl-10", searchQuery ? "pr-10" : "pr-4")}
            aria-label="Search workers by name or role"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
        <label className="block min-w-0 space-y-2">
          <span className={labelClass}>State</span>
          <select
            className={cn(inputClass, "py-2.5")}
            value={stateFilter}
            onChange={(event) => setStateFilter(event.target.value)}
            aria-label="Filter workers by state"
          >
            <option value="">All States</option>
            {WORKER_STATE_REGION_OPTIONS.map((state) => (
              <option key={state} value={state}>
                {state}
              </option>
            ))}
          </select>
        </label>
        <div className="min-w-0">
          <AutocompleteField
            label="Project"
            mode="single"
            allowClear
            selected={projectFilterId}
            onChange={setProjectFilterId}
            options={projectFilterOptions}
            pinnedOption={{ id: "__all_projects__", label: "All Projects" }}
            placeholder="All Projects"
            emptyMessage="No active projects."
            noMatchesMessage="No projects match your search."
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="p-4">Name</th>
              <th className="p-4">Contact</th>
              <th className="p-4">Trade</th>
              <th className="p-4">Tags</th>
              <th className="p-4">Licence Expiry</th>
              <th className="p-4">VOCs</th>
              <th className="p-4">Ticket Status</th>
              <th className="p-4">Worker Status</th>
              <th className="p-4">Projects</th>
              <th className="p-4">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleWorkers.map((w) => {
              const vocs = vocsByWorker[w.id] ?? [];
              const warning = getExpiryWarningText(w, vocs);
              const nonCompliant = isNonCompliant(w, vocs);
              const deleted = isWorkerDeleted(w);
              const revoked = !deleted && isWorkerRevoked(w);
              const assignedProjectIds = [
                ...new Set([
                  ...getWorkerAssignedProjectIds(w),
                  ...(workerProjectMap.get(w.id) ?? []),
                ]),
              ];
              const assignedProjects = projects.filter((project) =>
                assignedProjectIds.includes(project.id)
              );
              return (
                <tr
                  key={w.id}
                  id={organisationRowDomId("worker", w.id)}
                  className={cn(
                    "border-t border-slate-200 cursor-pointer hover:bg-orange-50",
                    nonCompliant && "bg-red-50",
                    highlightId === w.id && "ring-2 ring-inset ring-orange-300 bg-orange-50"
                  )}
                  onClick={() => openWorkerProfile(w)}
                >
                  <td className="p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <div onClick={(event) => event.stopPropagation()}>
                        <WorkerProfileAvatar
                          photoUrl={w.photo_url}
                          worker={w}
                          displayName={w.full_name}
                          size="sm"
                        />
                      </div>
                      <p className="font-semibold text-slate-900">{w.full_name}</p>
                      {w.is_apprentice ? (
                        <WorkerApprenticeBadge apprenticeYear={w.apprentice_year} />
                      ) : null}
                      <WorkerStateRegionBadge state={w.state} />
                    </div>
                    {warning && (
                      <p
                        className={cn(
                          "mt-1 flex items-center gap-1 text-xs",
                          nonCompliant ? "text-red-400" : "text-amber-400"
                        )}
                      >
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {warning}
                      </p>
                    )}
                  </td>
                  <td className="p-4 text-slate-600">
                    <p>{w.email}</p>
                    <p className="text-xs text-slate-500">{w.phone || "—"}</p>
                  </td>
                  <td className="p-4 text-slate-600">{w.trade || "—"}</td>
                  <td className="p-4 text-slate-600">
                    <WorkerTagsCell
                      workerId={w.id}
                      assignedTags={tagsByWorker.get(w.id) ?? []}
                      allTags={allTags}
                      onChanged={() => void loadWorkerTags()}
                      onError={showError}
                    />
                  </td>
                  <td className="p-4 text-slate-600">
                    {w.drivers_licence_expiry ?? "—"}
                  </td>
                  <td className="p-4 text-slate-600">
                    {vocs.length > 0 ? (
                      <span className="text-xs">
                        {vocs.length} VOC{vocs.length === 1 ? "" : "s"}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="p-4">
                    <TicketBadge worker={w} vocs={vocs} />
                  </td>
                  <td className="p-4">
                    <WorkerStatusBadge worker={w} />
                  </td>
                  <td className="p-4 text-slate-500">
                    {assignedProjects.length > 0
                      ? assignedProjects.map((project) => project.name).join(", ")
                      : resolveWorkerAssignedProjectName(w)}
                  </td>
                  <td className="p-4">
                    <WorkerRowActions
                      worker={w}
                      lastSignInAt={lastSignInByWorkerId[w.id] ?? null}
                      deleted={deleted}
                      revoked={revoked}
                      actionId={actionId}
                      onEdit={() => setEditingWorker(w)}
                      onAssign={() => setAssignWorker(w)}
                      onUnassign={() => void handleUnassign(w)}
                      onRevoke={() => void handleRevokeToggle(w)}
                      onDelete={() => setDeleteWorker(w)}
                      onInviteSuccess={(message, inviteSentAt) => {
                        showSuccess(message);
                        if (inviteSentAt) {
                          patchWorker({ ...w, invite_sent_at: inviteSentAt });
                        }
                      }}
                      onInviteError={showError}
                    />
                  </td>
                </tr>
              );
            })}
            {filteredWorkers.length === 0 && !loading && hasListFilters ? (
              <tr>
                <td colSpan={10} className="p-8 text-center text-slate-500">
                  <p>
                    {searchQuery.trim()
                      ? "No workers found matching your search"
                      : "No workers match the selected state or project filters."}
                  </p>
                  <button
                    type="button"
                    onClick={clearListFilters}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-orange-300 hover:text-orange-600"
                  >
                    <X className="h-4 w-4" />
                    Clear filters
                  </button>
                </td>
              </tr>
            ) : null}
            {filteredWorkers.length === 0 && !loading && !hasListFilters ? (
              <tr>
                <td colSpan={10} className="p-8 text-center text-slate-500">
                  {workerTab === "Current"
                    ? "No active workers. Add a worker or reactivate someone from Revoked Workers."
                    : workerTab === "Revoked"
                      ? "No revoked workers. Use Move to Archive to permanently delete a revoked employee."
                      : workerTab === "Deleted"
                        ? "No deleted workers. Deleted employees remain available in Admin Reports."
                        : 'No workers yet. Click "Add Worker" to start onboarding.'}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        {hasMoreWorkers ? (
          <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-center">
            <button
              type="button"
              onClick={() =>
                setVisibleCount((current) => current + WORKER_LIST_PAGE_SIZE)
              }
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-orange-300 hover:text-orange-600"
            >
              Show more workers ({visibleWorkers.length} of {filteredWorkers.length})
            </button>
          </div>
        ) : null}
      </div>

      {showModal && (
        <WorkerOnboardingModal
          onClose={() => setShowModal(false)}
          onSaved={() => {
            onRefresh();
            void loadWorkerTags();
          }}
          hideFinancialFields={hideFinancialFields}
        />
      )}

      {toast && (
        <Toast message={toast.message} variant={toast.variant} onDismiss={dismissToast} />
      )}

      {editingWorker && (
        <WorkerEditModal
          worker={editingWorker}
          onClose={() => setEditingWorker(null)}
          onSaved={(updated) => {
            patchWorker(updated);
          }}
          canManageWorkerRoles={canManageWorkerRoles}
        />
      )}

      {assignWorker && (
        <AssignToProjectsModal
          title={`Assign ${assignWorker.full_name} to Projects`}
          subtitle="Select one or more active projects for this worker."
          initialProjectIds={[
            ...new Set([
              ...getWorkerAssignedProjectIds(assignWorker),
              ...(workerProjectMap.get(assignWorker.id) ?? []),
            ]),
          ]}
          onClose={() => setAssignWorker(null)}
          onSave={async (projectIds) => {
            const { error } = await setWorkerProjectAssignments(assignWorker, projectIds);
            if (!error) {
              await loadAssignments();
              onRefresh();
            }
            return { error };
          }}
        />
      )}

      {deleteWorker ? (
        <DeleteWorkerConfirmModal
          workerName={deleteWorker.full_name}
          saving={deleting}
          archiveFromRevoked={isWorkerRevoked(deleteWorker)}
          onClose={() => {
            if (!deleting) setDeleteWorker(null);
          }}
          onConfirm={() => void handleConfirmDeleteWorker()}
        />
      ) : null}
    </div>
  );
}
