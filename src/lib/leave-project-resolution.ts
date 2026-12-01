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

export const MINOR_WORKS_PROJECT_NAME = "Minor Works";
export const MINOR_WORKS_PROJECT_SLUG = "minor-works";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type LeaveProjectResolution = {
  projectId: string | null;
  projectName: string | null;
  usedMinorWorksFallback: boolean;
};

type WorkerProjectSource =
  | Partial<
      Pick<
        Worker,
        | "id"
        | "assigned_project_id"
        | "assigned_project_ids"
        | "assigned_project_name"
        | "project_id"
        | "project_name"
      >
    >
  | null
  | undefined
  | Record<string, unknown>;

let minorWorksCache: { projectId: string; projectName: string } | null = null;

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

function asRecord(
  worker: WorkerProjectSource
): Record<string, unknown> | null {
  if (!worker || typeof worker !== "object") return null;
  return worker as Record<string, unknown>;
}

function findMinorWorksInCache(projects: DbProject[]): DbProject | null {
  const needle = MINOR_WORKS_PROJECT_NAME.toLowerCase();
  return (
    projects.find((project) => {
      const name = project.name.trim().toLowerCase();
      const slug = project.slug?.trim().toLowerCase() ?? "";
      return (
        name === needle ||
        slug === MINOR_WORKS_PROJECT_SLUG ||
        (name.includes("minor") && name.includes("work"))
      );
    }) ?? null
  );
}

/** Single-worker junction lookup — never loads the full assignments table. */
async function loadWorkerJunctionProjectIds(
  workerId: string | null | undefined
): Promise<string[]> {
  if (!workerId?.trim() || !isSupabaseConfigured()) return [];

  try {
    const { data, error } = await supabase
      .from("project_worker_assignments")
      .select("project_id, status")
      .eq("worker_id", workerId)
      .limit(20);

    if (error) {
      console.warn("[leave-project] junction lookup skipped:", error.message);
      return [];
    }

    const ids: string[] = [];
    for (const row of data ?? []) {
      const status = String((row as { status?: string }).status ?? "")
        .trim()
        .toLowerCase();
      if (
        status === "transferred" ||
        status === "unassigned" ||
        status === "pending"
      ) {
        continue;
      }
      const projectId = String(
        (row as { project_id?: string }).project_id ?? ""
      ).trim();
      if (isUuid(projectId) && !ids.includes(projectId)) ids.push(projectId);
    }
    return ids;
  } catch (cause) {
    console.warn("[leave-project] junction lookup failed:", cause);
    return [];
  }
}

/**
 * Look up or create the org "Minor Works" project used as leave/timesheet fallback.
 * Never throws; returns null projectId only if create/lookup both fail.
 */
export async function ensureMinorWorksProject(): Promise<{
  projectId: string | null;
  projectName: string;
  error: string | null;
}> {
  if (minorWorksCache?.projectId) {
    return { ...minorWorksCache, error: null };
  }

  if (!isSupabaseConfigured()) {
    return {
      projectId: null,
      projectName: MINOR_WORKS_PROJECT_NAME,
      error: "Supabase is not configured.",
    };
  }

  try {
    const cached = findMinorWorksInCache(getCachedProjects());
    if (cached?.id) {
      minorWorksCache = {
        projectId: cached.id,
        projectName: cached.name || MINOR_WORKS_PROJECT_NAME,
      };
      return { ...minorWorksCache, error: null };
    }

    for (const needle of [MINOR_WORKS_PROJECT_NAME, MINOR_WORKS_PROJECT_SLUG]) {
      const resolved = await resolveProjectId(needle);
      if (resolved.id && isUuid(resolved.id)) {
        minorWorksCache = {
          projectId: resolved.id,
          projectName:
            getProjectDisplayName(resolved.id)?.trim() || MINOR_WORKS_PROJECT_NAME,
        };
        return { ...minorWorksCache, error: null };
      }
    }

    const byName = await supabase
      .from("projects")
      .select("id, project_name, slug")
      .ilike("project_name", "%minor%work%")
      .limit(5);

    for (const row of byName.data ?? []) {
      const id = String((row as { id?: string }).id ?? "").trim();
      if (!isUuid(id)) continue;
      const name =
        String((row as { project_name?: string }).project_name ?? "").trim() ||
        MINOR_WORKS_PROJECT_NAME;
      minorWorksCache = { projectId: id, projectName: name };
      return { ...minorWorksCache, error: null };
    }

    const bySlug = await supabase
      .from("projects")
      .select("id, project_name, slug")
      .ilike("slug", "%minor%work%")
      .limit(5);

    for (const row of bySlug.data ?? []) {
      const id = String((row as { id?: string }).id ?? "").trim();
      if (!isUuid(id)) continue;
      const name =
        String((row as { project_name?: string }).project_name ?? "").trim() ||
        MINOR_WORKS_PROJECT_NAME;
      minorWorksCache = { projectId: id, projectName: name };
      return { ...minorWorksCache, error: null };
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
      return { ...minorWorksCache, error: null };
    }

    const message = created.error ?? "Could not create Minor Works project.";
    console.warn("[leave-project] Minor Works ensure failed:", message);
    return {
      projectId: null,
      projectName: MINOR_WORKS_PROJECT_NAME,
      error: message,
    };
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : "Minor Works lookup failed.";
    console.warn("[leave-project] Minor Works ensure threw:", cause);
    return {
      projectId: null,
      projectName: MINOR_WORKS_PROJECT_NAME,
      error: message,
    };
  }
}

/**
 * Resolve a worker's leave/timesheet project from assignment fields + junction.
 * Falls back to Minor Works when nothing resolves — never throws.
 */
export async function resolveWorkerLeaveProject(
  worker: WorkerProjectSource,
  preferredProjectId?: string | null
): Promise<LeaveProjectResolution> {
  const row = asRecord(worker);
  const preferred = preferredProjectId?.trim() || null;

  try {
    if (preferred) {
      if (isUuid(preferred)) {
        return {
          projectId: preferred,
          projectName:
            getProjectDisplayName(preferred)?.trim() ||
            firstNonEmpty(row?.assigned_project_name, row?.project_name) ||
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
      row?.assigned_project_id,
      row?.project_id,
      row?.assigned_project_ids
    );

    const fromHelper =
      row &&
      ("assigned_project_ids" in row || "assigned_project_id" in row)
        ? getWorkerAssignedProjectIds(
            row as Pick<Worker, "assigned_project_ids" | "assigned_project_id">
          )[0] ?? null
        : null;

    let projectId = firstUuid(fromFields, fromHelper);

    if (!projectId && row?.id) {
      const junctionIds = await loadWorkerJunctionProjectIds(String(row.id));
      projectId = firstUuid(junctionIds);
    }

    if (projectId) {
      return {
        projectId,
        projectName:
          firstNonEmpty(
            row?.assigned_project_name,
            row?.project_name,
            getProjectDisplayName(projectId)
          ) ?? null,
        usedMinorWorksFallback: false,
      };
    }

    const minorWorks = await ensureMinorWorksProject();
    return {
      projectId: minorWorks.projectId,
      projectName: minorWorks.projectName,
      usedMinorWorksFallback: true,
    };
  } catch (cause) {
    console.warn("[leave-project] resolve failed, trying Minor Works:", cause);
    const minorWorks = await ensureMinorWorksProject();
    return {
      projectId: minorWorks.projectId,
      projectName: minorWorks.projectName,
      usedMinorWorksFallback: true,
    };
  }
}
