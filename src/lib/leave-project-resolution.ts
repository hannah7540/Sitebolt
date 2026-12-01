import {
  buildWorkerProjectMap,
  fetchProjectWorkerAssignments,
} from "@/lib/project-assignments";
import {
  getCachedProjects,
  getProjectDisplayName,
  resolveProjectId,
  saveProject,
  type DbProject,
} from "@/lib/project-resolver";
import {
  getWorkerAssignedProjectIds,
  isSupabaseConfigured,
  supabase,
  type Worker,
} from "@/lib/supabase";
import { getWorkerCalendarProjectIds } from "@/lib/worker-calendar-grid";

export const MINOR_WORKS_PROJECT_NAME = "Minor Works";
export const MINOR_WORKS_PROJECT_SLUG = "minor-works";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type LeaveProjectResolution = {
  projectId: string | null;
  projectName: string | null;
  usedMinorWorksFallback: boolean;
};

type WorkerProjectSource = Partial<
  Pick<
    Worker,
    | "id"
    | "assigned_project_id"
    | "assigned_project_ids"
    | "assigned_project_name"
    | "project_id"
    | "project_name"
  >
> | null | undefined | Record<string, unknown>;

let minorWorksCache: { projectId: string; projectName: string } | null = null;
let junctionMapCache: {
  fetchedAt: number;
  map: Map<string, string[]>;
} | null = null;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

function firstUuid(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && isUuid(value)) return value.trim();
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string" && isUuid(item)) return item.trim();
      }
    }
  }
  return null;
}

function firstNonEmpty(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

function findMinorWorksInCache(projects: DbProject[]): DbProject | null {
  const needle = MINOR_WORKS_PROJECT_NAME.toLowerCase();
  return (
    projects.find(
      (project) =>
        project.name.trim().toLowerCase() === needle ||
        project.slug?.trim().toLowerCase() === MINOR_WORKS_PROJECT_SLUG
    ) ?? null
  );
}

async function loadWorkerJunctionProjectIds(
  workerId: string | null | undefined
): Promise<string[]> {
  if (!workerId?.trim() || !isSupabaseConfigured()) return [];

  const now = Date.now();
  if (!junctionMapCache || now - junctionMapCache.fetchedAt > 30_000) {
    const assignments = await fetchProjectWorkerAssignments();
    junctionMapCache = {
      fetchedAt: now,
      map: buildWorkerProjectMap(assignments),
    };
  }

  return junctionMapCache.map.get(workerId) ?? [];
}

/**
 * Look up or create the org "Minor Works" project used as leave/timesheet fallback.
 * Never throws; returns null only if Supabase is unavailable or create fails.
 */
export async function ensureMinorWorksProject(): Promise<{
  projectId: string | null;
  projectName: string;
}> {
  if (minorWorksCache?.projectId) {
    return minorWorksCache;
  }

  if (!isSupabaseConfigured()) {
    return { projectId: null, projectName: MINOR_WORKS_PROJECT_NAME };
  }

  const cached = findMinorWorksInCache(getCachedProjects());
  if (cached?.id) {
    minorWorksCache = {
      projectId: cached.id,
      projectName: cached.name || MINOR_WORKS_PROJECT_NAME,
    };
    return minorWorksCache;
  }

  const byName = await resolveProjectId(MINOR_WORKS_PROJECT_NAME);
  if (byName.id && isUuid(byName.id)) {
    minorWorksCache = {
      projectId: byName.id,
      projectName:
        getProjectDisplayName(byName.id)?.trim() || MINOR_WORKS_PROJECT_NAME,
    };
    return minorWorksCache;
  }

  const bySlug = await resolveProjectId(MINOR_WORKS_PROJECT_SLUG);
  if (bySlug.id && isUuid(bySlug.id)) {
    minorWorksCache = {
      projectId: bySlug.id,
      projectName:
        getProjectDisplayName(bySlug.id)?.trim() || MINOR_WORKS_PROJECT_NAME,
    };
    return minorWorksCache;
  }

  // Direct table lookup in case resolveProjectId failed for org-scope reasons.
  const byExactName = await supabase
    .from("projects")
    .select("id, project_name, slug")
    .ilike("project_name", MINOR_WORKS_PROJECT_NAME)
    .limit(1)
    .maybeSingle();
  if (byExactName.data?.id && isUuid(String(byExactName.data.id))) {
    minorWorksCache = {
      projectId: String(byExactName.data.id),
      projectName:
        String(byExactName.data.project_name ?? "").trim() ||
        MINOR_WORKS_PROJECT_NAME,
    };
    return minorWorksCache;
  }

  const byExactSlug = await supabase
    .from("projects")
    .select("id, project_name, slug")
    .eq("slug", MINOR_WORKS_PROJECT_SLUG)
    .limit(1)
    .maybeSingle();
  if (byExactSlug.data?.id && isUuid(String(byExactSlug.data.id))) {
    minorWorksCache = {
      projectId: String(byExactSlug.data.id),
      projectName:
        String(byExactSlug.data.project_name ?? "").trim() ||
        MINOR_WORKS_PROJECT_NAME,
    };
    return minorWorksCache;
  }

  const created = await saveProject({
    project_name: MINOR_WORKS_PROJECT_NAME,
    status: "Active",
    is_active: true,
  });

  if (created.project?.id && isUuid(created.project.id)) {
    minorWorksCache = {
      projectId: created.project.id,
      projectName: created.project.name || MINOR_WORKS_PROJECT_NAME,
    };
    return minorWorksCache;
  }

  console.warn(
    "[leave-project] Minor Works ensure failed:",
    created.error ?? "unknown"
  );
  return { projectId: null, projectName: MINOR_WORKS_PROJECT_NAME };
}

/**
 * Resolve a worker's leave/timesheet project from all known assignment stores.
 * Falls back to Minor Works (create-once) when nothing resolves — never throws.
 */
export async function resolveWorkerLeaveProject(
  worker: WorkerProjectSource | null | undefined,
  preferredProjectId?: string | null
): Promise<LeaveProjectResolution> {
  const preferred = preferredProjectId?.trim() || null;
  if (preferred) {
    if (isUuid(preferred)) {
      return {
        projectId: preferred,
        projectName:
          getProjectDisplayName(preferred)?.trim() ||
          firstNonEmpty(worker?.assigned_project_name, worker?.project_name) ||
          null,
        usedMinorWorksFallback: false,
      };
    }
    const resolvedPreferred = await resolveProjectId(preferred);
    if (resolvedPreferred.id && isUuid(resolvedPreferred.id)) {
      return {
        projectId: resolvedPreferred.id,
        projectName:
          getProjectDisplayName(resolvedPreferred.id)?.trim() || preferred,
        usedMinorWorksFallback: false,
      };
    }
  }

  const fromFields = firstUuid(
    worker?.assigned_project_id,
    worker?.project_id,
    worker?.assigned_project_ids
  );

  const fromHelper =
    worker &&
    ("assigned_project_ids" in worker || "assigned_project_id" in worker)
      ? getWorkerAssignedProjectIds(
          worker as Pick<Worker, "assigned_project_ids" | "assigned_project_id">
        )[0] ?? null
      : null;

  let projectId = firstUuid(fromFields, fromHelper);

  if (!projectId && worker?.id) {
    const junctionIds = await loadWorkerJunctionProjectIds(String(worker.id));
    projectId = firstUuid(junctionIds);
    if (!projectId) {
      const calendarIds = getWorkerCalendarProjectIds(
        {
          id: String(worker.id),
          assigned_project_id: (worker.assigned_project_id as string | null) ?? null,
          assigned_project_ids: Array.isArray(worker.assigned_project_ids)
            ? (worker.assigned_project_ids as string[])
            : [],
          project_id: (worker.project_id as string | null) ?? null,
        } as Worker,
        new Map([[String(worker.id), junctionIds]])
      );
      projectId = firstUuid(calendarIds);
    }
  }

  if (projectId) {
    const projectName =
      firstNonEmpty(
        worker?.assigned_project_name,
        worker?.project_name,
        getProjectDisplayName(projectId)
      ) ?? null;
    return {
      projectId,
      projectName,
      usedMinorWorksFallback: false,
    };
  }

  const minorWorks = await ensureMinorWorksProject();
  return {
    projectId: minorWorks.projectId,
    projectName: minorWorks.projectName,
    usedMinorWorksFallback: true,
  };
}
