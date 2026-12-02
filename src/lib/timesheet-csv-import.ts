import Papa from "papaparse";
import {
  CLOSE_NAME_MATCH_THRESHOLD,
  normalizePersonName,
  personNameSimilarity,
} from "@/lib/name-fuzzy-match";
import { sanitizeCsvHeader } from "@/lib/bulk-onboarding";
import { getWorkerDisplayName } from "@/lib/worker-utils";
import { getProjectDisplayName } from "@/lib/project-resolver";
import type { Worker } from "@/lib/supabase";

const HEADER_ALIASES = {
  fieldworkerName: new Set([
    "fieldworkername",
    "workername",
    "employeename",
    "name",
  ]),
  date: new Set(["date", "workdate", "day"]),
  activity: new Set(["activity", "task", "type", "category"]),
  startTime: new Set(["starttime", "start", "timestart"]),
  endTime: new Set(["endtime", "end", "finish", "finishtime", "timeend"]),
  duration: new Set(["duration", "hours", "hrs", "totalhours"]),
} as const;

export type TimesheetCsvRawRow = {
  fieldworkerName: string;
  dateRaw: string;
  activity: string;
  startRaw: string;
  endRaw: string;
  durationRaw: string;
  sourceRow: number;
};

export type TimesheetCsvActivityDraft = {
  startTime: string;
  endTime: string;
  label: string;
  category: "work" | "wfh";
  durationHours: number;
};

export type TimesheetCsvDayDraft = {
  csvWorkerName: string;
  workDate: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  workDurationHours: number;
  activities: TimesheetCsvActivityDraft[];
  notes: string | null;
  sourceRowCount: number;
};

export type TimesheetCsvMatchWorker = {
  id: string;
  displayName: string;
  assignedProjectId: string | null;
  assignedProjectName: string | null;
  state: string | null;
};

export type TimesheetCsvWorkerMatch =
  | {
      csvName: string;
      kind: "exact";
      worker: TimesheetCsvMatchWorker;
      dayCount: number;
      score: 1;
    }
  | {
      csvName: string;
      kind: "close";
      worker: TimesheetCsvMatchWorker;
      dayCount: number;
      score: number;
    }
  | {
      csvName: string;
      kind: "none";
      worker: null;
      dayCount: number;
      score: 0;
    };

export type TimesheetCsvImportEntry = {
  workerId: string;
  workerName?: string | null;
  workDate: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  activities: TimesheetCsvActivityDraft[];
  notes?: string | null;
};

function trimCell(value: unknown): string {
  if (value == null) return "";
  return String(value).replace(/^\uFEFF/, "").trim();
}

function pickHeader(
  headers: string[],
  aliases: Set<string>
): string | null {
  for (const header of headers) {
    if (aliases.has(header)) return header;
  }
  return null;
}

/** Parse Australian calendar dates (DD/MM/YYYY) into ISO YYYY-MM-DD. */
export function parseAustralianDate(value: string | null | undefined): string | null {
  const raw = trimCell(value);
  if (!raw) return null;

  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  const dateOnly = raw.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (dateOnly) {
    const day = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    let year = Number(dateOnly[3]);
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  // DD/MM/YYYY with optional time suffix — never treat as US MM/DD.
  const withTime = raw.match(
    /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?:\s+|T)(.+)$/i
  );
  if (withTime) {
    return parseAustralianDate(`${withTime[1]}/${withTime[2]}/${withTime[3]}`);
  }

  return null;
}

/** Extract HH:MM from `H:MM`, `HH:MM:SS`, or `DD/MM/YYYY H:MM`. */
export function parseAustralianTime(value: string | null | undefined): string | null {
  const raw = trimCell(value);
  if (!raw) return null;

  const timeOnly = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([AaPp][Mm]))?$/);
  if (timeOnly) {
    let hour = Number(timeOnly[1]);
    const minute = Number(timeOnly[2]);
    const meridiem = timeOnly[3]?.toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) return null;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }

  const withDate = raw.match(
    /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?:\s+|T)(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([AaPp][Mm]))?$/i
  );
  if (withDate) {
    let hour = Number(withDate[4]);
    const minute = Number(withDate[5]);
    const meridiem = withDate[6]?.toLowerCase();
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) return null;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }

  return null;
}

/** Parse duration as decimal hours from `7.5`, `7:30`, or `7h 30m`. */
export function parseDurationHours(value: string | null | undefined): number {
  const raw = trimCell(value);
  if (!raw) return 0;

  const hhmm = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (hhmm) {
    const hours = Number(hhmm[1]);
    const minutes = Number(hhmm[2]);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
    return Math.round((hours + minutes / 60) * 100) / 100;
  }

  const labeled = raw.match(/^(\d+(?:\.\d+)?)\s*h(?:ours?)?(?:\s*(\d+)\s*m(?:in(?:utes?)?)?)?$/i);
  if (labeled) {
    const hours = Number(labeled[1]);
    const minutes = labeled[2] ? Number(labeled[2]) : 0;
    return Math.round((hours + minutes / 60) * 100) / 100;
  }

  const numeric = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric * 100) / 100;
}

function minutesBetween(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  if (![sh, sm, eh, em].every((n) => Number.isFinite(n))) return 0;
  let minutes = eh * 60 + em - (sh * 60 + sm);
  if (minutes < 0) minutes += 24 * 60;
  return minutes;
}

function isBreakActivity(activity: string): boolean {
  const normalized = activity.trim().toLowerCase();
  return (
    normalized === "break" ||
    normalized === "breaks" ||
    normalized.includes("break") ||
    normalized === "lunch" ||
    normalized === "smoko"
  );
}

function isOffSiteActivity(activity: string): boolean {
  const normalized = activity.trim().toLowerCase().replace(/\s+/g, " ");
  return (
    normalized === "off site" ||
    normalized === "offsite" ||
    normalized === "off-site" ||
    normalized.includes("off site")
  );
}

function isWorkActivity(activity: string): boolean {
  if (isBreakActivity(activity)) return false;
  const normalized = activity.trim().toLowerCase();
  if (!normalized) return true;
  return (
    normalized.includes("working on site") ||
    normalized.includes("on site") ||
    isOffSiteActivity(activity) ||
    normalized === "work" ||
    normalized === "working"
  );
}

function compareHhmm(left: string, right: string): number {
  return left.localeCompare(right);
}

export function parseTimesheetCsvText(csvText: string): {
  rows: TimesheetCsvRawRow[];
  error: string | null;
  missingHeaders: string[];
} {
  const parsed = Papa.parse<Record<string, unknown>>(csvText, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (header) => sanitizeCsvHeader(header),
  });

  if (parsed.errors.length > 0 && (!parsed.data || parsed.data.length === 0)) {
    return {
      rows: [],
      error: parsed.errors[0]?.message || "Could not parse CSV.",
      missingHeaders: [],
    };
  }

  const headers = (parsed.meta.fields ?? []).map((header) => sanitizeCsvHeader(header));
  const fieldworkerKey = pickHeader(headers, HEADER_ALIASES.fieldworkerName);
  const dateKey = pickHeader(headers, HEADER_ALIASES.date);
  const activityKey = pickHeader(headers, HEADER_ALIASES.activity);
  const startKey = pickHeader(headers, HEADER_ALIASES.startTime);
  const endKey = pickHeader(headers, HEADER_ALIASES.endTime);
  const durationKey = pickHeader(headers, HEADER_ALIASES.duration);

  const missingHeaders: string[] = [];
  if (!fieldworkerKey) missingHeaders.push("Fieldworker Name");
  if (!dateKey) missingHeaders.push("Date");
  if (!activityKey) missingHeaders.push("Activity");
  if (!startKey) missingHeaders.push("Start Time");
  if (!endKey) missingHeaders.push("End Time");
  if (!durationKey) missingHeaders.push("Duration");

  if (missingHeaders.length > 0) {
    return {
      rows: [],
      error: `CSV is missing required column(s): ${missingHeaders.join(", ")}.`,
      missingHeaders,
    };
  }

  const rows: TimesheetCsvRawRow[] = [];
  parsed.data.forEach((row, index) => {
    const clean: Record<string, string> = {};
    for (const [key, value] of Object.entries(row ?? {})) {
      clean[sanitizeCsvHeader(key)] = trimCell(value);
    }

    const fieldworkerName = clean[fieldworkerKey!];
    const dateRaw = clean[dateKey!];
    if (!fieldworkerName && !dateRaw) return;

    rows.push({
      fieldworkerName,
      dateRaw,
      activity: clean[activityKey!],
      startRaw: clean[startKey!],
      endRaw: clean[endKey!],
      durationRaw: clean[durationKey!],
      sourceRow: index + 2,
    });
  });

  if (rows.length === 0) {
    return { rows: [], error: "CSV contains no timesheet rows.", missingHeaders: [] };
  }

  return { rows, error: null, missingHeaders: [] };
}

export function groupTimesheetCsvRows(rows: TimesheetCsvRawRow[]): {
  days: TimesheetCsvDayDraft[];
  parseErrors: string[];
} {
  type Bucket = {
    csvWorkerName: string;
    workDate: string;
    breakMinutes: number;
    workDurationHours: number;
    activities: TimesheetCsvActivityDraft[];
    hasOffSite: boolean;
    sourceRowCount: number;
  };

  const buckets = new Map<string, Bucket>();
  const parseErrors: string[] = [];

  for (const row of rows) {
    const csvWorkerName = row.fieldworkerName.trim().replace(/\s+/g, " ");
    if (!csvWorkerName) {
      parseErrors.push(`Row ${row.sourceRow}: missing Fieldworker Name.`);
      continue;
    }

    const workDate =
      parseAustralianDate(row.dateRaw) ||
      parseAustralianDate(row.startRaw) ||
      parseAustralianDate(row.endRaw);
    if (!workDate) {
      parseErrors.push(
        `Row ${row.sourceRow}: could not parse date "${row.dateRaw}" (expected DD/MM/YYYY).`
      );
      continue;
    }

    const startTime = parseAustralianTime(row.startRaw);
    const endTime = parseAustralianTime(row.endRaw);
    const durationHours = parseDurationHours(row.durationRaw);
    const key = `${normalizePersonName(csvWorkerName)}|${workDate}`;
    const bucket =
      buckets.get(key) ??
      ({
        csvWorkerName,
        workDate,
        breakMinutes: 0,
        workDurationHours: 0,
        activities: [],
        hasOffSite: false,
        sourceRowCount: 0,
      } satisfies Bucket);

    bucket.sourceRowCount += 1;

    if (isBreakActivity(row.activity)) {
      let minutes = 0;
      if (startTime && endTime) {
        minutes = minutesBetween(startTime, endTime);
      } else if (durationHours > 0) {
        minutes = Math.round(durationHours * 60);
      }
      bucket.breakMinutes += Math.max(0, minutes);
      buckets.set(key, bucket);
      continue;
    }

    if (!startTime || !endTime) {
      parseErrors.push(
        `Row ${row.sourceRow}: could not parse start/end time for "${csvWorkerName}" on ${workDate}.`
      );
      buckets.set(key, bucket);
      continue;
    }

    const label = isOffSiteActivity(row.activity)
      ? "Off Site"
      : row.activity.trim() || "WORKING ON SITE";
    const category = isOffSiteActivity(row.activity) ? "wfh" : "work";
    if (isOffSiteActivity(row.activity)) bucket.hasOffSite = true;

    const slotHours =
      durationHours > 0
        ? durationHours
        : Math.round((minutesBetween(startTime, endTime) / 60) * 100) / 100;

    if (isWorkActivity(row.activity) || !row.activity.trim()) {
      bucket.workDurationHours =
        Math.round((bucket.workDurationHours + slotHours) * 100) / 100;
      bucket.activities.push({
        startTime,
        endTime,
        label: label.toUpperCase() === "WORKING ON SITE" ? "WORKING ON SITE" : label,
        category,
        durationHours: slotHours,
      });
    }

    buckets.set(key, bucket);
  }

  const days: TimesheetCsvDayDraft[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.activities.length === 0) {
      if (bucket.breakMinutes > 0) {
        parseErrors.push(
          `${bucket.csvWorkerName} on ${bucket.workDate}: only break rows found — skipped.`
        );
      }
      continue;
    }

    const sorted = [...bucket.activities].sort((left, right) =>
      compareHhmm(left.startTime, right.startTime)
    );
    const startTime = sorted.reduce(
      (min, row) => (compareHhmm(row.startTime, min) < 0 ? row.startTime : min),
      sorted[0].startTime
    );
    const endTime = sorted.reduce(
      (max, row) => (compareHhmm(row.endTime, max) > 0 ? row.endTime : max),
      sorted[0].endTime
    );

    days.push({
      csvWorkerName: bucket.csvWorkerName,
      workDate: bucket.workDate,
      startTime,
      endTime,
      breakMinutes: Math.round(bucket.breakMinutes),
      workDurationHours: bucket.workDurationHours,
      activities: sorted,
      notes: bucket.hasOffSite ? "Off Site" : null,
      sourceRowCount: bucket.sourceRowCount,
    });
  }

  days.sort((left, right) => {
    const byName = left.csvWorkerName.localeCompare(right.csvWorkerName, undefined, {
      sensitivity: "base",
    });
    if (byName !== 0) return byName;
    return left.workDate.localeCompare(right.workDate);
  });

  return { days, parseErrors };
}

export function toTimesheetCsvMatchWorker(
  worker: Worker
): TimesheetCsvMatchWorker {
  const assignedProjectId =
    worker.assigned_project_id?.trim() ||
    worker.project_id?.trim() ||
    (Array.isArray(worker.assigned_project_ids)
      ? worker.assigned_project_ids.find((id) => String(id ?? "").trim())?.trim()
      : null) ||
    null;

  const assignedProjectName =
    worker.assigned_project_name?.trim() ||
    worker.project_name?.trim() ||
    (assignedProjectId ? getProjectDisplayName(assignedProjectId) : null) ||
    null;

  return {
    id: worker.id,
    displayName: getWorkerDisplayName(worker),
    assignedProjectId,
    assignedProjectName,
    state: worker.state?.trim() || null,
  };
}

export function matchTimesheetCsvWorkers(
  days: TimesheetCsvDayDraft[],
  workers: TimesheetCsvMatchWorker[],
  threshold = CLOSE_NAME_MATCH_THRESHOLD
): TimesheetCsvWorkerMatch[] {
  const dayCounts = new Map<string, { display: string; count: number }>();
  for (const day of days) {
    const key = normalizePersonName(day.csvWorkerName);
    const existing = dayCounts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      dayCounts.set(key, { display: day.csvWorkerName, count: 1 });
    }
  }

  const byExact = new Map<string, TimesheetCsvMatchWorker>();
  for (const worker of workers) {
    const key = normalizePersonName(worker.displayName);
    if (key && !byExact.has(key)) byExact.set(key, worker);

    const tokens = key.split(" ").filter(Boolean);
    if (tokens.length >= 2) {
      const reversed = [...tokens].reverse().join(" ");
      if (!byExact.has(reversed)) byExact.set(reversed, worker);
    }
  }

  const matches: TimesheetCsvWorkerMatch[] = [];
  for (const [key, meta] of dayCounts.entries()) {
    const exact = byExact.get(key);
    if (exact) {
      matches.push({
        csvName: meta.display,
        kind: "exact",
        worker: exact,
        dayCount: meta.count,
        score: 1,
      });
      continue;
    }

    let best: TimesheetCsvMatchWorker | null = null;
    let bestScore = 0;
    for (const worker of workers) {
      const score = personNameSimilarity(meta.display, worker.displayName);
      if (score > bestScore) {
        bestScore = score;
        best = worker;
      }
    }

    if (best && bestScore >= threshold) {
      matches.push({
        csvName: meta.display,
        kind: "close",
        worker: best,
        dayCount: meta.count,
        score: bestScore,
      });
    } else {
      matches.push({
        csvName: meta.display,
        kind: "none",
        worker: null,
        dayCount: meta.count,
        score: 0,
      });
    }
  }

  matches.sort((left, right) => {
    const order = { close: 0, none: 1, exact: 2 } as const;
    const byKind = order[left.kind] - order[right.kind];
    if (byKind !== 0) return byKind;
    return left.csvName.localeCompare(right.csvName, undefined, {
      sensitivity: "base",
    });
  });

  return matches;
}

export function buildTimesheetCsvImportEntries(input: {
  days: TimesheetCsvDayDraft[];
  assignments: Map<string, string>; // normalized csv name -> workerId
}): TimesheetCsvImportEntry[] {
  const entries: TimesheetCsvImportEntry[] = [];
  for (const day of input.days) {
    const workerId = input.assignments.get(normalizePersonName(day.csvWorkerName));
    if (!workerId) continue;
    entries.push({
      workerId,
      workerName: day.csvWorkerName,
      workDate: day.workDate,
      startTime: day.startTime,
      endTime: day.endTime,
      breakMinutes: day.breakMinutes,
      activities: day.activities,
      notes: day.notes,
    });
  }
  return entries;
}
