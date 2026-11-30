"use client";

import {
  APPRENTICE_YEARS,
  type ApprenticeYear,
} from "@/lib/worker-apprentice";
import { labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

interface WorkerApprenticeFieldsProps {
  isApprentice: boolean;
  apprenticeYear: ApprenticeYear | null;
  onIsApprenticeChange: (value: boolean) => void;
  onApprenticeYearChange: (value: ApprenticeYear | null) => void;
  disabled?: boolean;
  error?: string;
  idPrefix?: string;
  className?: string;
}

export default function WorkerApprenticeFields({
  isApprentice,
  apprenticeYear,
  onIsApprenticeChange,
  onApprenticeYearChange,
  disabled = false,
  error,
  idPrefix = "worker-apprentice",
  className,
}: WorkerApprenticeFieldsProps) {
  return (
    <div className={cn("space-y-3", className)}>
      <label className="flex items-center gap-2">
        <input
          id={`${idPrefix}-flag`}
          type="checkbox"
          checked={isApprentice}
          onChange={(event) => {
            const checked = event.target.checked;
            onIsApprenticeChange(checked);
            if (!checked) onApprenticeYearChange(null);
          }}
          disabled={disabled}
          className="h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
        />
        <span className={labelClass}>Apprentice? (Yes/No)</span>
      </label>

      {isApprentice ? (
        <div
          className="space-y-2"
          id={`${idPrefix}-year`}
          data-onboarding-field="apprentice_year"
        >
          <p className={labelClass}>
            Apprentice Year <span className="text-red-500">*</span>
          </p>
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="Apprentice year"
          >
            {APPRENTICE_YEARS.map((year) => {
              const selected = apprenticeYear === year;
              return (
                <button
                  key={year}
                  type="button"
                  disabled={disabled}
                  onClick={() => onApprenticeYearChange(year)}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-sm font-semibold transition",
                    selected
                      ? "border-orange-500 bg-orange-500 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:border-orange-400 hover:text-orange-600",
                    disabled && "cursor-not-allowed opacity-60"
                  )}
                >
                  Year {year}
                </button>
              );
            })}
          </div>
          {error ? <p className="text-xs text-red-600">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
