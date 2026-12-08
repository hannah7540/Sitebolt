"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import DocketDetailModal from "@/components/dockets/DocketDetailModal";
import {
  emptyDayDocketStats,
  type DayDocket,
  type DayDocketFilter,
  type DayDocketStats,
} from "@/lib/day-dockets";
import { cardClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

export default function DocketsAdminDashboard() {
  const [stats, setStats] = useState<DayDocketStats>(emptyDayDocketStats());
  const [dockets, setDockets] = useState<DayDocket[]>([]);
  const [filter, setFilter] = useState<DayDocketFilter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<DayDocket | null>(null);

  const load = useCallback(async (nextFilter: DayDocketFilter) => {
    setLoading(true);
    setError(null);
    try {
      const [statsRes, listRes] = await Promise.all([
        fetch("/api/dockets/stats", { credentials: "same-origin", cache: "no-store" }),
        fetch(`/api/dockets?filter=${encodeURIComponent(nextFilter)}`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
      ]);
      const statsPayload = (await statsRes.json()) as {
        stats?: DayDocketStats;
        error?: string;
      };
      const listPayload = (await listRes.json()) as {
        dockets?: DayDocket[];
        error?: string;
      };
      if (!statsRes.ok) throw new Error(statsPayload.error || "Failed to load stats.");
      if (!listRes.ok) throw new Error(listPayload.error || "Failed to load dockets.");
      setStats(statsPayload.stats ?? emptyDayDocketStats());
      setDockets(listPayload.dockets ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  const cards: Array<{
    id: DayDocketFilter;
    label: string;
    value: number;
    tone: "neutral" | "alert";
  }> = [
    { id: "signed_today", label: "Signed Today", value: stats.signedToday, tone: "neutral" },
    { id: "signed_7", label: "Signed Last 7 Days", value: stats.signedLast7Days, tone: "neutral" },
    {
      id: "signed_30",
      label: "Signed Last 30 Days",
      value: stats.signedLast30Days,
      tone: "neutral",
    },
    {
      id: "unsigned",
      label: "Unsigned Dockets",
      value: stats.unsignedOpen,
      tone: "alert",
    },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Dockets dashboard</h1>
        <p className="text-sm text-slate-500">
          Click a summary card to filter the register. Open any row for full detail.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => setFilter(card.id)}
            className={cn(
              cardClass,
              "p-4 text-left transition",
              filter === card.id && "ring-2 ring-orange-500",
              card.tone === "alert" &&
                "border-amber-300 bg-amber-50 hover:border-amber-400"
            )}
          >
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              {card.tone === "alert" ? (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              ) : null}
              {card.label}
            </p>
            <p
              className={cn(
                "mt-2 text-3xl font-bold",
                card.tone === "alert" ? "text-amber-800" : "text-slate-900"
              )}
            >
              {card.value}
            </p>
          </button>
        ))}
      </div>

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      <div className={cn(cardClass, "overflow-hidden")}>
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-bold text-slate-900">Docket register</h2>
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="text-xs font-semibold text-orange-600 hover:text-orange-700"
          >
            Show all
          </button>
        </div>
        {loading ? (
          <p className="flex items-center gap-2 px-4 py-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
            Loading dockets…
          </p>
        ) : dockets.length === 0 ? (
          <p className="px-4 py-8 text-sm text-slate-500">No dockets for this filter.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {dockets.map((docket) => (
              <li key={docket.id}>
                <button
                  type="button"
                  onClick={() => setSelected(docket)}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {docket.docket_number} · {docket.project_name || "Project"}
                    </p>
                    <p className="text-xs text-slate-500">
                      {docket.docket_date} · {docket.worker_name || "Worker"}
                    </p>
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">
                      {docket.work_description}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold",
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
