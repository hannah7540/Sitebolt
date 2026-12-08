"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import SignaturePad from "@/components/forms/SignaturePad";
import DocketDetailModal from "@/components/dockets/DocketDetailModal";
import {
  nswTodayIsoDate,
  type DayDocket,
} from "@/lib/day-dockets";
import { fetchProjects, type DbProject } from "@/lib/project-resolver";
import { cardClass, inputClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

export default function WorkerDayDocketsView({
  workerName,
}: {
  workerName?: string;
}) {
  const [projects, setProjects] = useState<DbProject[]>([]);
  const [dockets, setDockets] = useState<DayDocket[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<DayDocket | null>(null);
  const [showForm, setShowForm] = useState(true);

  const [projectId, setProjectId] = useState("");
  const [docketDate, setDocketDate] = useState(nswTodayIsoDate());
  const [workDescription, setWorkDescription] = useState("");
  const [hoursWorked, setHoursWorked] = useState("");
  const [plantMaterials, setPlantMaterials] = useState("");
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [clientAvailable, setClientAvailable] = useState(true);
  const [clientName, setClientName] = useState("");
  const [clientSignature, setClientSignature] = useState<string | null>(null);
  const [unsignedReason, setUnsignedReason] = useState("");

  const activeProjects = useMemo(
    () => projects.filter((project) => project.is_active !== false && !project.is_archived),
    [projects]
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const projectRows = await fetchProjects();
      setProjects(projectRows);
      const response = await fetch("/api/dockets?mine=1", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const payload = (await response.json()) as { dockets?: DayDocket[]; error?: string };
      if (!response.ok) throw new Error(payload.error || "Failed to load dockets.");
      setDockets(payload.dockets ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onUploadPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      const uploaded: string[] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/api/dockets/upload", {
          method: "POST",
          body: form,
          credentials: "same-origin",
        });
        const payload = (await response.json()) as { url?: string; error?: string };
        if (!response.ok || !payload.url) {
          throw new Error(payload.error || "Photo upload failed.");
        }
        uploaded.push(payload.url);
      }
      setPhotoUrls((current) => [...current, ...uploaded]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Photo upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const resetForm = () => {
    setProjectId("");
    setDocketDate(nswTodayIsoDate());
    setWorkDescription("");
    setHoursWorked("");
    setPlantMaterials("");
    setPhotoUrls([]);
    setClientAvailable(true);
    setClientName("");
    setClientSignature(null);
    setUnsignedReason("");
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (!projectId) throw new Error("Select a project / job.");
      if (!workDescription.trim()) throw new Error("Work description is required.");
      if (clientAvailable) {
        if (!clientName.trim()) throw new Error("Client printed name is required.");
        if (!clientSignature?.startsWith("data:image/")) {
          throw new Error("Client signature is required.");
        }
      } else if (!unsignedReason.trim()) {
        throw new Error("Reason for no signature is required.");
      }

      const response = await fetch("/api/dockets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          projectId,
          docketDate,
          workDescription,
          hoursWorked: hoursWorked === "" ? null : Number(hoursWorked),
          plantMaterials,
          photoUrls,
          isSigned: clientAvailable,
          clientName: clientAvailable ? clientName : null,
          clientSignature: clientAvailable ? clientSignature : null,
          unsignedReason: clientAvailable ? null : unsignedReason,
        }),
      });
      const payload = (await response.json()) as { docket?: DayDocket; error?: string };
      if (!response.ok || !payload.docket) {
        throw new Error(payload.error || "Failed to submit docket.");
      }
      setMessage(`Submitted ${payload.docket.docket_number}.`);
      resetForm();
      setShowForm(false);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Submit failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-orange-600">
          Day dockets
        </p>
        <h1 className="text-2xl font-bold text-slate-900">
          {workerName ? `Hi ${workerName}` : "Your day dockets"}
        </h1>
        <p className="text-sm text-slate-500">
          Submit today&apos;s work with client sign-off or a reason if no signature.
        </p>
      </div>

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {message}
        </p>
      ) : null}

      {!showForm ? (
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700"
        >
          <Plus className="h-4 w-4" />
          New day docket
        </button>
      ) : (
        <form onSubmit={onSubmit} className={cn(cardClass, "space-y-4 p-4")}>
          <h2 className="text-lg font-bold text-slate-900">New day docket</h2>

          <div>
            <label className={labelClass}>Project / Job *</label>
            <select
              className={inputClass}
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              required
            >
              <option value="">Select project</option>
              {activeProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name || project.project_name || project.slug}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelClass}>Date *</label>
            <input
              type="date"
              className={inputClass}
              value={docketDate}
              onChange={(event) => setDocketDate(event.target.value)}
              required
            />
          </div>

          <div>
            <label className={labelClass}>Work description *</label>
            <textarea
              className={cn(inputClass, "min-h-[110px]")}
              value={workDescription}
              onChange={(event) => setWorkDescription(event.target.value)}
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelClass}>Hours worked</label>
              <input
                type="number"
                min="0"
                step="0.25"
                className={inputClass}
                value={hoursWorked}
                onChange={(event) => setHoursWorked(event.target.value)}
              />
            </div>
            <div>
              <label className={labelClass}>Site photos</label>
              <input
                type="file"
                accept="image/*"
                multiple
                className={inputClass}
                onChange={(event) => void onUploadPhotos(event.target.files)}
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>Plant / materials notes</label>
            <textarea
              className={cn(inputClass, "min-h-[80px]")}
              value={plantMaterials}
              onChange={(event) => setPlantMaterials(event.target.value)}
            />
          </div>

          {photoUrls.length > 0 ? (
            <div className="grid grid-cols-3 gap-2">
              {photoUrls.map((url) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={url}
                  src={url}
                  alt="Upload"
                  className="h-20 w-full rounded-lg border object-cover"
                />
              ))}
            </div>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-sm font-bold text-slate-900">Client sign-off</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setClientAvailable(true)}
                className={cn(
                  "rounded-lg px-3 py-2 text-sm font-semibold",
                  clientAvailable
                    ? "bg-orange-600 text-white"
                    : "bg-white text-slate-700 ring-1 ring-slate-200"
                )}
              >
                Client available (Yes)
              </button>
              <button
                type="button"
                onClick={() => setClientAvailable(false)}
                className={cn(
                  "rounded-lg px-3 py-2 text-sm font-semibold",
                  !clientAvailable
                    ? "bg-amber-600 text-white"
                    : "bg-white text-slate-700 ring-1 ring-slate-200"
                )}
              >
                No signature
              </button>
            </div>

            {clientAvailable ? (
              <div className="mt-4 space-y-3">
                <div>
                  <label className={labelClass}>Client printed name *</label>
                  <input
                    className={inputClass}
                    value={clientName}
                    onChange={(event) => setClientName(event.target.value)}
                    required={clientAvailable}
                  />
                </div>
                <SignaturePad
                  label="Client signature *"
                  value={clientSignature}
                  onChange={setClientSignature}
                  required
                />
              </div>
            ) : (
              <div className="mt-4">
                <label className={labelClass}>Reason for no signature *</label>
                <textarea
                  className={cn(inputClass, "min-h-[90px]")}
                  value={unsignedReason}
                  onChange={(event) => setUnsignedReason(event.target.value)}
                  required={!clientAvailable}
                />
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-3 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Submit day docket
          </button>
        </form>
      )}

      <div className={cn(cardClass, "overflow-hidden")}>
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-bold text-slate-900">Recent dockets</h2>
        </div>
        {loading ? (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
            Loading…
          </p>
        ) : dockets.length === 0 ? (
          <p className="px-4 py-6 text-sm text-slate-500">No dockets submitted yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {dockets.slice(0, 20).map((docket) => (
              <li key={docket.id}>
                <button
                  type="button"
                  onClick={() => setSelected(docket)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {docket.docket_number} · {docket.project_name || "Project"}
                    </p>
                    <p className="text-xs text-slate-500">{docket.docket_date}</p>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-semibold",
                      docket.is_signed
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-900"
                    )}
                  >
                    {docket.is_signed ? "Signed" : "Unsigned"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selected ? (
        <DocketDetailModal docket={selected} onClose={() => setSelected(null)} />
      ) : null}
    </div>
  );
}
