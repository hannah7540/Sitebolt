import type { SupabaseClient } from "@supabase/supabase-js";
import { MINOR_WORKS_PROJECT_NAME } from "@/lib/leave-project-resolution";
import {
  submitApprovedTimesheetsAdmin,
  type AdminTimesheetSubmitInput,
} from "@/lib/admin-timesheet-submit";
import { isProjectUuid } from "@/lib/project-resolver";
import {
  stampOrganisationId,
  shouldStripOrganisationIdOnWrite,
} from "@/lib/tenant-scope";
import type { TimesheetCsvImportEntry } from "@/lib/timesheet-csv-import";
import { getWorkerDisplayName } from "@/lib/worker-utils";

const INSERT_CHUNK_SIZE = 100;
const WORKER_ID_CHUNK = 200;

export type TimesheetCsvImportResult = {
  imported: number;
  duplicatesSkipped: number;
  disregarded: number;
  error: string | null;
};

type WorkerProjectRow = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  worker_name?: string | null;
  email?: string | null;
  state?: string | null;
  assigned_project_id?: string | null;
  assigned_project_ids?: string[] | null;
  project_id?: string | null;
  assigned_project_name?: string | null;
  project_name?: string | null;
};

function asUuid(value: string | null | undefined): string | null {
  const trimmed = value?.trim() || "";
  return isProjectUuid(trimmed) ? trimmed : null;
}

function formatDateOnly(value: string): string {
  return String(value ?? "").trim().slice(0, 10);
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort();
}

async function ensureMinorWorksProjectAdmin(
  client: SupabaseClient
): Promise<{ projectId: string | null; projectName: string; error: string | null }> {
  const byName = await client
    .from("projects")
    .select("id, project_name, slug")
    .ilike("project_name", "%minor%work%")
    .limit(5);

  if (!byName.error) {
    for (const row of byName.data ?? []) {
      const id = asUuid(String((row as { id?: string }).id ?? ""));
      if (!id) continue;
      const name =
        String((row as { project_name?: string }).project_name ?? "").trim() ||
        MINOR_WORKS_PROJECT_NAME;
      return { projectId: id, projectName: name, error: null };
    }
  }

  const bySlug = await client
    .from("projects")
    .select("id, project_name, slug")
    .ilike("slug", "%minor%work%")
    .limit(5);

  if (!bySlug.error) {
    for (const row of bySlug.data ?? []) {
      const id = asUuid(String((row as { id?: string }).id ?? ""));
      if (!id) continue;
      const name =
        String((row as { project_name?: string }).project_name ?? "").trim() ||
        MINOR_WORKS_PROJECT_NAME;
      return { projectId: id, projectName: name, error: null };
    }
  }

  return {
    projectId: null,
    projectName: MINOR_WORKS_PROJECT_NAME,
    error:
      byName.error?.message ||
      bySlug.error?.message ||
      "Minor Works project was not found. Create a Minor Works project before importing.",
  };
}

async function fetchWorkersByIds(
  client: SupabaseClient,
  workerIds: string[]
): Promise<Map<string, WorkerProjectRow>> {
  const map = new Map<string, WorkerProjectRow>();
  const ids = uniqueSorted(workerIds);
  for (let i = 0; i < ids.length; i += WORKER_ID_CHUNK) {
    const chunk = ids.slice(i, i + WORKER_ID_CHUNK);
    const { data, error } = await client
      .from("workers")
      .select(
        "id, first_name, last_name, full_name, worker_name, email, state, assigned_project_id, assigned_project_ids, project_id, assigned_project_name, project_name"
      )
      .in("id", chunk);

    if (error) {
      throw new Error(error.message);
    }

    for (const row of data ?? []) {
      const worker = row as WorkerProjectRow;
      if (worker.id) map.set(worker.id, worker);
    }
  }
  return map;
}

async function fetchExistingTimesheetKeys(
  client: SupabaseClient,
  workerIds: string[],
  startDate: string,
  endDate: string,
  organisationId: string | null
): Promise<Set<string>> {
  const keys = new Set<string>();
  const ids = uniqueSorted(workerIds);
  if (ids.length === 0 || !startDate || !endDate) return keys;

  for (let i = 0; i < ids.length; i += WORKER_ID_CHUNK) {
    const chunk = ids.slice(i, i + WORKER_ID_CHUNK);
    let query = client
      .from("worker_timesheets")
      .select("worker_id, work_date")
      .in("worker_id", chunk)
      .gte("work_date", startDate)
      .lte("work_date", endDate);

    if (organisationId) {
      query = query.or(
        `organisation_id.eq.${organisationId},organisation_id.is.null`
      );
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(error.message);
    }

    for (const row of data ?? []) {
      const workerId = String((row as { worker_id?: string }).worker_id ?? "").trim();
      const workDate = formatDateOnly(
        String((row as { work_date?: string }).work_date ?? "")
      );
      if (workerId && workDate) keys.add(`${workerId}_${workDate}`);
    }
  }

  return keys;
}

function resolveWorkerProject(
  worker: WorkerProjectRow | undefined,
  minorWorks: { projectId: string | null; projectName: string }
): { projectId: string; projectName: string } {
  const fromId =
    asUuid(worker?.assigned_project_id) ||
    asUuid(worker?.project_id) ||
    (Array.isArray(worker?.assigned_project_ids)
      ? worker?.assigned_project_ids
          .map((id) => asUuid(id))
          .find((id): id is string => Boolean(id))
      : null) ||
    null;

  if (fromId) {
    return {
      projectId: fromId,
      projectName:
        worker?.assigned_project_name?.trim() ||
        worker?.project_name?.trim() ||
        MINOR_WORKS_PROJECT_NAME,
    };
  }

  if (!minorWorks.projectId) {
    throw new Error(
      "Could not resolve Minor Works project for workers without an assigned project."
    );
  }

  return {
    projectId: minorWorks.projectId,
    projectName: minorWorks.projectName || MINOR_WORKS_PROJECT_NAME,
  };
}

function toAdminInputs(input: {
  entries: TimesheetCsvImportEntry[];
  workersById: Map<string, WorkerProjectRow>;
  minorWorks: { projectId: string | null; projectName: string };
  approvedBy: string;
  approvedByName: string | null;
}): AdminTimesheetSubmitInput[] {
  return input.entries.map((entry) => {
    const worker = input.workersById.get(entry.workerId);
    const project = resolveWorkerProject(worker, input.minorWorks);
    const activities =
      entry.activities.length > 0
        ? entry.activities.map((activity, index) => ({
            id: `csv-${entry.workDate}-${index}-${activity.startTime}`,
            startTime: activity.startTime,
            endTime: activity.endTime,
            label: activity.label,
            category: activity.category,
            durationMode: "partial" as const,
            hours: activity.durationHours,
          }))
        : [
            {
              id: `csv-${entry.workDate}-${entry.startTime}`,
              startTime: entry.startTime,
              endTime: entry.endTime,
              label: "WORKING ON SITE",
              category: "work" as const,
              durationMode: "partial" as const,
            },
          ];

    return {
      workerId: entry.workerId,
      workerName:
        entry.workerName?.trim() ||
        (worker ? getWorkerDisplayName(worker) : null),
      workDate: entry.workDate,
      projectId: project.projectId,
      timesheetProject: {
        id: project.projectId,
        client: "",
        project: project.projectName,
        address: "",
      },
      activities,
      breaks: [],
      breakMinutes: Math.max(0, Math.round(entry.breakMinutes || 0)),
      notes: entry.notes?.trim() || null,
      workerState: worker?.state ?? null,
      approvedBy: input.approvedBy,
      createdBy: input.approvedBy,
      submittedBy: input.approvedBy,
      approvedByName: input.approvedByName,
      submittedByAdmin: true,
    } satisfies AdminTimesheetSubmitInput;
  });
}

/**
 * Import approved timesheets from pre-matched CSV day entries.
 * Uses each worker's assigned_project_id, falling back to Minor Works.
 */
export async function importTimesheetsFromCsvEntries(input: {
  client: SupabaseClient;
  entries: TimesheetCsvImportEntry[];
  disregardedCount: number;
  overwriteExisting?: boolean;
  approvedBy: string;
  approvedByName?: string | null;
  organisationId?: string | null;
}): Promise<TimesheetCsvImportResult> {
  const entries = Array.isArray(input.entries) ? input.entries.filter(Boolean) : [];
  const disregarded = Math.max(0, Math.round(input.disregardedCount || 0));

  if (entries.length === 0) {
    return {
      imported: 0,
      duplicatesSkipped: 0,
      disregarded,
      error: null,
    };
  }

  const workerIds = uniqueSorted(entries.map((entry) => entry.workerId));
  const workDates = uniqueSorted(entries.map((entry) => formatDateOnly(entry.workDate)));
  const startDate = workDates[0];
  const endDate = workDates[workDates.length - 1];

  const [workersById, existingKeys, minorWorks] = await Promise.all([
    fetchWorkersByIds(input.client, workerIds),
    fetchExistingTimesheetKeys(
      input.client,
      workerIds,
      startDate,
      endDate,
      input.organisationId ?? null
    ),
    ensureMinorWorksProjectAdmin(input.client),
  ]);

  if (minorWorks.error && !minorWorks.projectId) {
    return {
      imported: 0,
      duplicatesSkipped: 0,
      disregarded,
      error: minorWorks.error,
    };
  }

  const overwrite = Boolean(input.overwriteExisting);
  const toInsert: TimesheetCsvImportEntry[] = [];
  let duplicatesSkipped = 0;

  for (const entry of entries) {
    const key = `${entry.workerId}_${formatDateOnly(entry.workDate)}`;
    if (!overwrite && existingKeys.has(key)) {
      duplicatesSkipped += 1;
      continue;
    }
    toInsert.push(entry);
  }

  if (toInsert.length === 0) {
    return {
      imported: 0,
      duplicatesSkipped,
      disregarded,
      error: null,
    };
  }

  if (overwrite) {
    const deleteIds = uniqueSorted(
      toInsert
        .filter((entry) =>
          existingKeys.has(`${entry.workerId}_${formatDateOnly(entry.workDate)}`)
        )
        .map((entry) => entry.workerId)
    );
    if (deleteIds.length > 0) {
      for (let i = 0; i < deleteIds.length; i += WORKER_ID_CHUNK) {
        const chunk = deleteIds.slice(i, i + WORKER_ID_CHUNK);
        const dates = uniqueSorted(
          toInsert
            .filter((entry) => chunk.includes(entry.workerId))
            .map((entry) => formatDateOnly(entry.workDate))
        );
        const { error } = await input.client
          .from("worker_timesheets")
          .delete()
          .in("worker_id", chunk)
          .in("work_date", dates);
        if (error) {
          return {
            imported: 0,
            duplicatesSkipped,
            disregarded,
            error: error.message,
          };
        }
      }
    }
  }

  const adminInputs = toAdminInputs({
    entries: toInsert,
    workersById,
    minorWorks: {
      projectId: minorWorks.projectId,
      projectName: minorWorks.projectName,
    },
    approvedBy: input.approvedBy,
    approvedByName: input.approvedByName ?? null,
  });

  let imported = 0;
  for (let i = 0; i < adminInputs.length; i += INSERT_CHUNK_SIZE) {
    const chunk = adminInputs.slice(i, i + INSERT_CHUNK_SIZE);
    const result = await submitApprovedTimesheetsAdmin(input.client, chunk);
    if (result.error) {
      return {
        imported,
        duplicatesSkipped,
        disregarded,
        error: result.error,
      };
    }

    // Best-effort organisation stamp for multi-tenant rows that were inserted
    // without organisation_id (admin submit path does not always set it).
    if (input.organisationId && result.data.length > 0) {
      const ids = result.data.map((row) => row.id).filter(Boolean);
      if (ids.length > 0) {
        const stamped = stampOrganisationId(
          { organisation_id: input.organisationId },
          input.organisationId
        );
        const { error: stampError } = await input.client
          .from("worker_timesheets")
          .update(stamped)
          .in("id", ids);
        if (
          stampError &&
          !shouldStripOrganisationIdOnWrite(stampError.message, input.organisationId)
        ) {
          // Non-fatal for A Plus / legacy schemas — import already succeeded.
          console.warn("[timesheet-csv-import] organisation stamp:", stampError.message);
        }
      }
    }

    imported += result.data.length;
  }

  return {
    imported,
    duplicatesSkipped,
    disregarded,
    error: null,
  };
}
