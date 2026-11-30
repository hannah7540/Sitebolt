export const APPRENTICE_YEARS = [1, 2, 3, 4] as const;

export type ApprenticeYear = (typeof APPRENTICE_YEARS)[number];

export function normalizeApprenticeYear(value: unknown): ApprenticeYear | null {
  if (value == null || value === "") return null;
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim())
        : NaN;
  if (numeric === 1 || numeric === 2 || numeric === 3 || numeric === 4) {
    return numeric;
  }
  return null;
}

/** Normalize apprentice flag + year for create/update payloads. */
export function resolveApprenticeWriteFields(
  isApprentice: boolean | null | undefined,
  apprenticeYear: unknown
): { is_apprentice: boolean; apprentice_year: ApprenticeYear | null } {
  const flagged = isApprentice === true;
  if (!flagged) {
    return { is_apprentice: false, apprentice_year: null };
  }
  return {
    is_apprentice: true,
    apprentice_year: normalizeApprenticeYear(apprenticeYear),
  };
}

export function apprenticeYearRequiredMessage(
  isApprentice: boolean | null | undefined,
  apprenticeYear: unknown
): string | null {
  if (isApprentice !== true) return null;
  if (normalizeApprenticeYear(apprenticeYear) == null) {
    return "Select apprentice year (1, 2, 3, or 4).";
  }
  return null;
}

export function formatApprenticeYearLabel(
  year: ApprenticeYear | null | undefined
): string | null {
  const normalized = normalizeApprenticeYear(year);
  return normalized == null ? null : `Year ${normalized}`;
}
