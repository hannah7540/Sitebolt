"use client";

import { useState } from "react";
import { Loader2, Trash2, X } from "lucide-react";
import { getCalendarEventPresentation } from "@/lib/calendar-event-styles";
import {
  calendarModalOverlayClass,
  modalClass,
} from "@/lib/ui-classes";
import type { WorkerCalendarEvent } from "@/lib/worker-calendar-events";
import { getWorkerDisplayName } from "@/lib/worker-utils";
import type { Worker } from "@/lib/supabase";

function formatDisplayDate(iso: string): string {
  const parsed = new Date(`${iso.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function leaveTypeLabel(event: WorkerCalendarEvent): string {
  const notes = event.notes?.trim() ?? "";
  const known = [
    "Annual Leave",
    "Sick Leave",
    "Personal Leave",
    "Carers Leave",
    "Leave without pay",
    "Flexi RDO",
    "Public Holiday",
    "Picnic Day",
    "RDO",
  ];
  const matched = known.find((label) => notes.toLowerCase().startsWith(label.toLowerCase()));
  if (matched) return matched;
  switch (event.leave_kind) {
    case "sick":
      return "Sick Leave";
    case "personal":
      return "Personal Leave";
    case "carers":
      return "Carers Leave";
    case "leave_without_pay":
      return "Leave without pay";
    case "public_holiday":
      return "Public Holiday";
    case "picnic_day":
      return "Picnic Day";
    case "flexi_rdo":
      return "Flexi RDO";
    case "rdo":
      return "RDO";
    default:
      break;
  }
  if (event.event_type === "RDO") return "RDO";
  const presentation = getCalendarEventPresentation(event).label;
  return presentation || "Leave";
}

interface CalendarDayLeavePopupProps {
  worker: Worker;
  date: string;
  events: WorkerCalendarEvent[];
  canDelete: boolean;
  onClose: () => void;
  onAddLeave: () => void;
  onDeleted: (
    event: WorkerCalendarEvent,
    result: {
      deletedLeaveRequestId?: string | null;
      updatedLeaveRequest?: { id: string; startDate: string; endDate: string } | null;
      splitLeaveRequest?: { id: string; startDate: string; endDate: string } | null;
    }
  ) => void;
}

export default function CalendarDayLeavePopup({
  worker,
  date,
  events,
  canDelete,
  onClose,
  onAddLeave,
  onDeleted,
}: CalendarDayLeavePopupProps) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workerName = getWorkerDisplayName(worker);
  const displayDate = formatDisplayDate(date);

  const handleDelete = async (event: WorkerCalendarEvent) => {
    setError(null);
    setDeletingId(event.id);
    try {
      const { browserAuthHeaders } = await import("@/lib/browser-auth-headers");
      const headers = await browserAuthHeaders();
      const response = await fetch("/api/accounts/calendar/leave-item", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({
          workerId: worker.id,
          workDate: date,
          eventId: event.id,
          leaveRequestId: event.leave_request_id,
          leaveType: leaveTypeLabel(event),
          displayCode: event.display_code,
          leaveKind: event.leave_kind,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        error?: string | null;
        deletedLeaveRequestId?: string | null;
        updatedLeaveRequest?: { id: string; startDate: string; endDate: string } | null;
        splitLeaveRequest?: { id: string; startDate: string; endDate: string } | null;
      } | null;
      if (!response.ok || body?.error) {
        setError(body?.error || "Failed to delete leave.");
        return;
      }
      onDeleted(event, body ?? {});
      setConfirmId(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to delete leave.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className={calendarModalOverlayClass} onClick={onClose}>
      <div
        className={`${modalClass} max-w-md`}
        onClick={(clickEvent) => clickEvent.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="day-leave-title"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="day-leave-title" className="text-lg font-bold text-slate-900">
              Leave on this day
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {workerName} · {displayDate}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5 text-slate-400" />
          </button>
        </div>

        <ul className="space-y-2">
          {events.map((event) => {
            const presentation = getCalendarEventPresentation(event);
            const label = leaveTypeLabel(event);
            const confirming = confirmId === event.id;
            return (
              <li
                key={event.id}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span
                      className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                      style={presentation.style}
                    >
                      {presentation.label}
                    </span>
                    <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                      {label}
                    </p>
                  </div>
                  {canDelete ? (
                    <button
                      type="button"
                      aria-label={`Delete ${label}`}
                      disabled={deletingId !== null}
                      onClick={() => setConfirmId(event.id)}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      {deletingId === event.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </button>
                  ) : null}
                </div>
                {confirming ? (
                  <div className="mt-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-slate-800">
                    <p>
                      Delete {label} for {workerName} on {displayDate}? This will also
                      remove its linked leave timesheet entry.
                    </p>
                    <div className="mt-2 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        disabled={deletingId === event.id}
                        className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(event)}
                        disabled={deletingId !== null}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>

        {error ? (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          {canDelete ? (
            <button
              type="button"
              onClick={onAddLeave}
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-600"
            >
              Add leave
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
