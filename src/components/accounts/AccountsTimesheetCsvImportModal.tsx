"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Loader2,
  Search,
  Upload,
  X,
} from "lucide-react";
import {
  buildTimesheetCsvImportEntries,
  groupTimesheetCsvRows,
  matchTimesheetCsvWorkers,
  parseTimesheetCsvText,
  toTimesheetCsvMatchWorker,
  type TimesheetCsvDayDraft,
  type TimesheetCsvMatchWorker,
  type TimesheetCsvWorkerMatch,
} from "@/lib/timesheet-csv-import";
import { normalizePersonName } from "@/lib/name-fuzzy-match";
import {
  fetchWorkers,
  isWorkerDeleted,
  isWorkerRevoked,
  type Worker,
} from "@/lib/supabase";
import { getProjectDisplayName } from "@/lib/project-resolver";
import { cn } from "@/lib/utils";
import { inputClass, labelClass } from "@/lib/ui-classes";

type Step = 1 | 2 | 3;

type ResolutionState =
  | { status: "confirmed"; workerId: string }
  | { status: "disregarded" }
  | { status: "pending" };

interface AccountsTimesheetCsvImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (summary: string) => void;
}

function isActiveImportWorker(worker: Worker): boolean {
  if (isWorkerDeleted(worker) || isWorkerRevoked(worker)) return false;
  const status = String(worker.status ?? "").trim().toLowerCase();
  return status !== "deleted" && status !== "revoked";
}

function WorkerSearchSelect({
  workers,
  value,
  onChange,
  disabled,
}: {
  workers: TimesheetCsvMatchWorker[];
  value: string;
  onChange: (workerId: string) => void;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return workers.slice(0, 80);
    return workers
      .filter((worker) => worker.displayName.toLowerCase().includes(needle))
      .slice(0, 80);
  }, [query, workers]);

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search workers…"
          disabled={disabled}
          className={cn(inputClass, "h-9 pl-8 text-sm")}
        />
      </div>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className={cn(inputClass, "h-9 text-sm")}
      >
        <option value="">Select Site-Bolt worker…</option>
        {filtered.map((worker) => (
          <option key={worker.id} value={worker.id}>
            {worker.displayName}
            {worker.assignedProjectName
              ? ` · ${worker.assignedProjectName}`
              : " · Minor Works"}
          </option>
        ))}
      </select>
    </div>
  );
}

export default function AccountsTimesheetCsvImportModal({
  open,
  onClose,
  onImported,
}: AccountsTimesheetCsvImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [step, setStep] = useState<Step>(1);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [days, setDays] = useState<TimesheetCsvDayDraft[]>([]);
  const [matches, setMatches] = useState<TimesheetCsvWorkerMatch[]>([]);
  const [workers, setWorkers] = useState<TimesheetCsvMatchWorker[]>([]);
  const [workersLoading, setWorkersLoading] = useState(false);
  const [resolutions, setResolutions] = useState<Record<string, ResolutionState>>(
    {}
  );
  const [exactOpen, setExactOpen] = useState(false);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const reset = useCallback(() => {
    setStep(1);
    setFileName(null);
    setParseError(null);
    setParseWarnings([]);
    setDays([]);
    setMatches([]);
    setResolutions({});
    setExactOpen(false);
    setOverwriteExisting(false);
    setImporting(false);
    setImportError(null);
    setSummary(null);
    setDragActive(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setWorkersLoading(true);
    void (async () => {
      try {
        const rows = await fetchWorkers();
        if (cancelled) return;
        const active = rows
          .filter(isActiveImportWorker)
          .map(toTimesheetCsvMatchWorker)
          .sort((left, right) =>
            left.displayName.localeCompare(right.displayName, undefined, {
              sensitivity: "base",
            })
          );
        setWorkers(active);
      } catch (cause) {
        if (!cancelled) {
          setParseError(
            cause instanceof Error
              ? cause.message
              : "Failed to load Site-Bolt workers."
          );
        }
      } finally {
        if (!cancelled) setWorkersLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (workers.length === 0 || days.length === 0) return;
    const nextMatches = matchTimesheetCsvWorkers(days, workers);
    setMatches(nextMatches);
    setResolutions((prev) => {
      const next: Record<string, ResolutionState> = { ...prev };
      for (const row of nextMatches) {
        const key = normalizePersonName(row.csvName);
        if (next[key]?.status === "confirmed" || next[key]?.status === "disregarded") {
          continue;
        }
        if (row.kind === "exact" && row.worker) {
          next[key] = { status: "confirmed", workerId: row.worker.id };
        } else if (!next[key]) {
          next[key] = { status: "pending" };
        }
      }
      return next;
    });
  }, [workers, days]);

  const workersById = useMemo(() => {
    const map = new Map<string, TimesheetCsvMatchWorker>();
    for (const worker of workers) map.set(worker.id, worker);
    return map;
  }, [workers]);

  const exactMatches = useMemo(
    () => matches.filter((row) => row.kind === "exact"),
    [matches]
  );
  const closeMatches = useMemo(
    () => matches.filter((row) => row.kind === "close"),
    [matches]
  );
  const unmatched = useMemo(
    () => matches.filter((row) => row.kind === "none"),
    [matches]
  );

  const pendingReviewCount = useMemo(() => {
    let pending = 0;
    for (const row of [...closeMatches, ...unmatched]) {
      const key = normalizePersonName(row.csvName);
      const resolution = resolutions[key];
      if (!resolution || resolution.status === "pending") pending += 1;
    }
    return pending;
  }, [closeMatches, unmatched, resolutions]);

  const disregardedDayCount = useMemo(() => {
    let count = 0;
    for (const row of matches) {
      const key = normalizePersonName(row.csvName);
      if (resolutions[key]?.status === "disregarded") count += row.dayCount;
    }
    return count;
  }, [matches, resolutions]);

  const handleFileText = useCallback(
    (text: string, name: string) => {
      setParseError(null);
      setImportError(null);
      setSummary(null);
      setFileName(name);

      const parsed = parseTimesheetCsvText(text);
      if (parsed.error) {
        setDays([]);
        setMatches([]);
        setResolutions({});
        setParseError(parsed.error);
        setStep(1);
        return;
      }

      const grouped = groupTimesheetCsvRows(parsed.rows);
      setDays(grouped.days);
      setParseWarnings(grouped.parseErrors.slice(0, 12));

      const nextMatches = matchTimesheetCsvWorkers(grouped.days, workers);
      setMatches(nextMatches);

      const nextResolutions: Record<string, ResolutionState> = {};
      for (const row of nextMatches) {
        const key = normalizePersonName(row.csvName);
        if (row.kind === "exact" && row.worker) {
          nextResolutions[key] = {
            status: "confirmed",
            workerId: row.worker.id,
          };
        } else {
          nextResolutions[key] = { status: "pending" };
        }
      }
      setResolutions(nextResolutions);
      setStep(2);
    },
    [workers]
  );

  const readFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      if (!file.name.toLowerCase().endsWith(".csv")) {
        setParseError("Please upload a .csv file.");
        return;
      }
      const text = await file.text();
      handleFileText(text, file.name);
    },
    [handleFileText]
  );

  const onDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragActive(false);
      const file = event.dataTransfer.files?.[0];
      void readFile(file);
    },
    [readFile]
  );

  const setResolution = (csvName: string, next: ResolutionState) => {
    const key = normalizePersonName(csvName);
    setResolutions((prev) => ({ ...prev, [key]: next }));
  };

  const approveAllCloseMatches = () => {
    setResolutions((prev) => {
      const next = { ...prev };
      for (const row of closeMatches) {
        if (!row.worker) continue;
        const key = normalizePersonName(row.csvName);
        const current = next[key];
        if (current?.status === "disregarded") continue;
        next[key] = { status: "confirmed", workerId: row.worker.id };
      }
      return next;
    });
  };

  const disregardAllUnmatched = () => {
    setResolutions((prev) => {
      const next = { ...prev };
      for (const row of unmatched) {
        const key = normalizePersonName(row.csvName);
        next[key] = { status: "disregarded" };
      }
      return next;
    });
  };

  const handleImport = async () => {
    if (pendingReviewCount > 0 || importing) return;
    setImporting(true);
    setImportError(null);
    setSummary(null);

    try {
      const assignments = new Map<string, string>();
      for (const row of matches) {
        const key = normalizePersonName(row.csvName);
        const resolution = resolutions[key];
        if (resolution?.status === "confirmed") {
          assignments.set(key, resolution.workerId);
        }
      }

      const entries = buildTimesheetCsvImportEntries({ days, assignments });
      const response = await fetch("/api/accounts/timesheets/import-csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entries,
          disregardedCount: disregardedDayCount,
          overwriteExisting,
        }),
      });

      const rawText = await response.text();
      type ImportResponse = {
        error?: string;
        imported?: number;
        duplicatesSkipped?: number;
        disregarded?: number;
      };
      let payload: ImportResponse | null = null;
      try {
        payload = rawText ? (JSON.parse(rawText) as ImportResponse) : null;
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const detail =
          (payload?.error ?? "").trim() ||
          rawText.trim() ||
          `HTTP ${response.status} ${response.statusText || ""}`.trim();
        console.error("[timesheet-csv-import] client import failed:", {
          status: response.status,
          payload,
          rawText,
        });
        throw new Error(detail || "Failed to import timesheets.");
      }

      const imported = payload?.imported ?? 0;
      const duplicatesSkipped = payload?.duplicatesSkipped ?? 0;
      const disregarded = payload?.disregarded ?? disregardedDayCount;
      const message = `${imported} timesheet${imported === 1 ? "" : "s"} imported, ${duplicatesSkipped} duplicate${duplicatesSkipped === 1 ? "" : "s"} skipped, ${disregarded} disregarded`;
      setSummary(message);
      setStep(3);
      onImported(message);
    } catch (cause) {
      const message =
        cause instanceof Error && cause.message.trim()
          ? cause.message
          : "Failed to import timesheets.";
      console.error("[timesheet-csv-import] client exception:", cause);
      setImportError(message);
    } finally {
      setImporting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">
              Import Timesheets (CSV)
            </h3>
            <p className="mt-0.5 text-sm text-slate-500">
              Step {step} of 3 —{" "}
              {step === 1
                ? "Upload & parse"
                : step === 2
                  ? "Match workers & approve disregard"
                  : "Import complete"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            aria-label="Close import modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {step === 1 ? (
            <div className="space-y-4">
              <div
                onDragEnter={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={(event) => {
                  event.preventDefault();
                  setDragActive(false);
                }}
                onDrop={onDrop}
                className={cn(
                  "flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition",
                  workersLoading
                    ? "cursor-wait border-slate-200 bg-slate-50 opacity-70"
                    : "cursor-pointer",
                  dragActive
                    ? "border-orange-400 bg-orange-50"
                    : "border-slate-300 bg-slate-50 hover:border-orange-300 hover:bg-orange-50/40"
                )}
                onClick={() => {
                  if (workersLoading) return;
                  fileInputRef.current?.click();
                }}
              >
                <Upload className="h-8 w-8 text-orange-500" />
                <p className="mt-3 text-sm font-semibold text-slate-800">
                  Drop a CSV here or click to browse
                </p>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  Required columns: Fieldworker Name, Date, Activity, Start Time,
                  End Time, Duration. Dates are parsed as Australian DD/MM/YYYY.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    void readFile(event.target.files?.[0]);
                  }}
                />
              </div>
              {workersLoading ? (
                <p className="inline-flex items-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
                  Loading workers for matching…
                </p>
              ) : (
                <p className="text-sm text-slate-500">
                  {workers.length} active Site-Bolt worker
                  {workers.length === 1 ? "" : "s"} ready for matching.
                </p>
              )}
              {fileName ? (
                <p className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <FileSpreadsheet className="h-4 w-4 text-orange-500" />
                  {fileName}
                </p>
              ) : null}
              {parseError ? (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {parseError}
                </p>
              ) : null}
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
                <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-emerald-800">
                  {exactMatches.length} Exact Matches
                </span>
                <span className="text-slate-300">·</span>
                <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-900">
                  {closeMatches.length} Close Matches (needs OK)
                </span>
                <span className="text-slate-300">·</span>
                <span className="rounded-full bg-rose-100 px-2.5 py-1 text-rose-900">
                  {unmatched.length} Unmatched (needs approval)
                </span>
              </div>

              {parseWarnings.length > 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <p className="font-semibold">Parse notes</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {parseWarnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={overwriteExisting}
                  onChange={(event) => setOverwriteExisting(event.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                />
                Overwrite existing timesheets for the same worker + date
              </label>

              <section className="rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setExactOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
                >
                  <span className="text-sm font-semibold text-slate-900">
                    Exact Matches ({exactMatches.length})
                  </span>
                  {exactOpen ? (
                    <ChevronDown className="h-4 w-4 text-slate-500" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-slate-500" />
                  )}
                </button>
                {exactOpen ? (
                  <div className="space-y-2 border-t border-slate-200 px-4 py-3">
                    {exactMatches.length === 0 ? (
                      <p className="text-sm text-slate-500">No exact matches.</p>
                    ) : (
                      exactMatches.map((row) => (
                        <div
                          key={row.csvName}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">
                              {row.csvName}
                            </p>
                            <p className="text-xs text-slate-600">
                              → {row.worker?.displayName} ·{" "}
                              {row.worker?.assignedProjectName ||
                                (row.worker?.assignedProjectId
                                  ? getProjectDisplayName(row.worker.assignedProjectId)
                                  : null) ||
                                "Minor Works"}{" "}
                              · {row.dayCount} day{row.dayCount === 1 ? "" : "s"}
                            </p>
                          </div>
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">
                            <Check className="h-3.5 w-3.5" />
                            Matched
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                ) : null}
              </section>

              <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-amber-950">
                    Close Matches (needs OK)
                  </h4>
                  {closeMatches.length > 0 ? (
                    <button
                      type="button"
                      onClick={approveAllCloseMatches}
                      className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                    >
                      Approve All Close Matches
                    </button>
                  ) : null}
                </div>
                {closeMatches.length === 0 ? (
                  <p className="text-sm text-slate-600">No close matches.</p>
                ) : (
                  closeMatches.map((row) => {
                    const key = normalizePersonName(row.csvName);
                    const resolution = resolutions[key] ?? { status: "pending" };
                    const selectedWorkerId =
                      resolution.status === "confirmed"
                        ? resolution.workerId
                        : row.worker?.id || "";
                    const selectedWorker =
                      workersById.get(selectedWorkerId) || row.worker;

                    return (
                      <div
                        key={row.csvName}
                        className="space-y-3 rounded-lg border border-amber-200 bg-white p-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">
                              {row.csvName}
                              <span className="ml-2 text-xs font-medium text-slate-500">
                                {row.dayCount} day{row.dayCount === 1 ? "" : "s"}
                              </span>
                            </p>
                            <p className="mt-0.5 text-xs text-slate-600">
                              Suggested → {row.worker?.displayName} (
                              {Math.round(row.score * 100)}% match) ·{" "}
                              {selectedWorker?.assignedProjectName || "Minor Works"}
                            </p>
                          </div>
                          {resolution.status === "confirmed" ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">
                              Confirmed
                            </span>
                          ) : resolution.status === "disregarded" ? (
                            <span className="rounded-full bg-slate-200 px-2 py-1 text-xs font-semibold text-slate-700">
                              Disregarded
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">
                              Needs OK
                            </span>
                          )}
                        </div>
                        <WorkerSearchSelect
                          workers={workers}
                          value={selectedWorkerId}
                          disabled={resolution.status === "disregarded"}
                          onChange={(workerId) => {
                            if (!workerId) {
                              setResolution(row.csvName, { status: "pending" });
                              return;
                            }
                            setResolution(row.csvName, {
                              status: "confirmed",
                              workerId,
                            });
                          }}
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const workerId = selectedWorkerId || row.worker?.id;
                              if (!workerId) return;
                              setResolution(row.csvName, {
                                status: "confirmed",
                                workerId,
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            <Check className="h-3.5 w-3.5" />
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setResolution(row.csvName, { status: "disregarded" })
                            }
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Approve Disregard
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </section>

              <section className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-rose-950">
                    No Match (needs approval to disregard)
                  </h4>
                  {unmatched.length > 0 ? (
                    <button
                      type="button"
                      onClick={disregardAllUnmatched}
                      className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-50"
                    >
                      Approve Disregard All Unmatched
                    </button>
                  ) : null}
                </div>
                {unmatched.length === 0 ? (
                  <p className="text-sm text-slate-600">No unmatched workers.</p>
                ) : (
                  unmatched.map((row) => {
                    const key = normalizePersonName(row.csvName);
                    const resolution = resolutions[key] ?? { status: "pending" };
                    const selectedWorkerId =
                      resolution.status === "confirmed" ? resolution.workerId : "";

                    return (
                      <div
                        key={row.csvName}
                        className="space-y-3 rounded-lg border border-rose-200 bg-white p-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">
                              {row.csvName}
                            </p>
                            <p className="text-xs text-slate-600">
                              {row.dayCount} timesheet day
                              {row.dayCount === 1 ? "" : "s"} — assign a worker or
                              explicitly approve disregard
                            </p>
                          </div>
                          {resolution.status === "confirmed" ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-semibold text-emerald-800">
                              Assigned
                            </span>
                          ) : resolution.status === "disregarded" ? (
                            <span className="rounded-full bg-slate-200 px-2 py-1 text-xs font-semibold text-slate-700">
                              Disregard approved
                            </span>
                          ) : (
                            <span className="rounded-full bg-rose-100 px-2 py-1 text-xs font-semibold text-rose-900">
                              Needs approval
                            </span>
                          )}
                        </div>
                        <div>
                          <p className={labelClass}>Assign to Site-Bolt worker</p>
                          <WorkerSearchSelect
                            workers={workers}
                            value={selectedWorkerId}
                            disabled={resolution.status === "disregarded"}
                            onChange={(workerId) => {
                              if (!workerId) {
                                setResolution(row.csvName, { status: "pending" });
                                return;
                              }
                              setResolution(row.csvName, {
                                status: "confirmed",
                                workerId,
                              });
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setResolution(row.csvName, { status: "disregarded" })
                          }
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Approve Disregard
                        </button>
                      </div>
                    );
                  })
                )}
              </section>

              {importError ? (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {importError}
                </p>
              ) : null}
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-3 py-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <Check className="h-6 w-6" />
              </div>
              <p className="text-lg font-semibold text-slate-900">Import complete</p>
              <p className="text-sm text-slate-600">{summary}</p>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-4">
          <div className="text-sm text-slate-600">
            {step === 2 ? (
              pendingReviewCount > 0 ? (
                <span>
                  {pendingReviewCount} item{pendingReviewCount === 1 ? "" : "s"} still
                  need review before import.
                </span>
              ) : (
                <span className="text-emerald-700">
                  All close / unmatched rows resolved. Ready to import{" "}
                  {days.length - disregardedDayCount} timesheet
                  {days.length - disregardedDayCount === 1 ? "" : "s"}.
                </span>
              )
            ) : (
              <span>
                {days.length > 0
                  ? `${days.length} grouped timesheet day${days.length === 1 ? "" : "s"} parsed`
                  : "Waiting for CSV upload"}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {step === 2 ? (
              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setImportError(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {step === 3 ? "Close" : "Cancel"}
            </button>
            {step === 2 ? (
              <button
                type="button"
                onClick={() => void handleImport()}
                disabled={pendingReviewCount > 0 || importing || days.length === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
              >
                {importing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                Import Timesheets
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
