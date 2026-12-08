"use client";

import { X } from "lucide-react";
import type { DayDocket } from "@/lib/day-dockets";
import { formatNswDateTime } from "@/lib/day-dockets";
import { cardClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

export default function DocketDetailModal({
  docket,
  onClose,
}: {
  docket: DayDocket;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className={cn(cardClass, "max-h-[90vh] w-full max-w-2xl overflow-y-auto p-5")}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-orange-600">
              {docket.docket_number}
            </p>
            <h2 className="text-xl font-bold text-slate-900">
              {docket.project_name || "Project"} · {docket.docket_date}
            </h2>
            <p className="text-sm text-slate-500">
              {docket.worker_name || "Worker"} ·{" "}
              {docket.is_signed ? (
                <span className="font-semibold text-emerald-700">Signed</span>
              ) : (
                <span className="font-semibold text-amber-700">Unsigned</span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold uppercase text-slate-500">Hours</dt>
            <dd className="text-slate-900">{docket.hours_worked ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold uppercase text-slate-500">Created</dt>
            <dd className="text-slate-900">{formatNswDateTime(docket.created_at)}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-semibold uppercase text-slate-500">Work description</dt>
            <dd className="whitespace-pre-wrap text-slate-900">{docket.work_description}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-semibold uppercase text-slate-500">Plant / materials</dt>
            <dd className="whitespace-pre-wrap text-slate-900">
              {docket.plant_materials || "—"}
            </dd>
          </div>
        </dl>

        {docket.photo_urls.length > 0 ? (
          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold uppercase text-slate-500">Photos</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {docket.photo_urls.map((url) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={url}
                  src={url}
                  alt="Docket photo"
                  className="h-28 w-full rounded-lg border border-slate-200 object-cover"
                />
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
          {docket.is_signed ? (
            <>
              <p className="text-xs font-semibold uppercase text-slate-500">Client sign-off</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {docket.client_name || "—"}
              </p>
              <p className="text-xs text-slate-500">
                Signed {formatNswDateTime(docket.signed_at)}
              </p>
              {docket.client_signature ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={docket.client_signature}
                  alt="Client signature"
                  className="mt-3 max-h-40 rounded-lg border border-slate-200 bg-white object-contain"
                />
              ) : null}
            </>
          ) : (
            <>
              <p className="text-xs font-semibold uppercase text-amber-700">
                Reason for no signature
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-900">
                {docket.unsigned_reason || "—"}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
