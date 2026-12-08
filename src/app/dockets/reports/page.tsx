import { cardClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

export default function DocketsReportsPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Reports</h1>
        <p className="text-sm text-slate-500">
          Phase 2 placeholder — date range, project filter, and PDF/Excel export.
        </p>
      </div>
      <div className={cn(cardClass, "space-y-4 p-5")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Date range
            </label>
            <div className="mt-1 flex gap-2">
              <input type="date" disabled className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
              <input type="date" disabled className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Project
            </label>
            <select disabled className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <option>All projects</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled
            className="rounded-lg bg-orange-600/60 px-4 py-2.5 text-sm font-semibold text-white"
          >
            Export PDF
          </button>
          <button
            type="button"
            disabled
            className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-500"
          >
            Export Excel
          </button>
        </div>
        <p className="text-sm text-slate-500">
          Export wiring lands in Phase 2. Filters and buttons are ready for that work.
        </p>
      </div>
    </div>
  );
}
