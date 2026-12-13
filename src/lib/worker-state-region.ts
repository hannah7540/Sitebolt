export const WORKER_STATE_REGION_OPTIONS = [
  "ACT",
  "NSW",
  "WA",
  "NZ",
] as const;

export type WorkerStateRegion = (typeof WORKER_STATE_REGION_OPTIONS)[number];

/** Lightweight display map — keep out of client UI imports of pay-rule modules. */
export const STATE_PAY_RULE_TEMPLATE_DISPLAY_NAMES: Record<
  WorkerStateRegion,
  string
> = {
  ACT: "ACT Site Worker",
  NSW: "NSW Site Worker",
  WA: "WA Site Worker",
  NZ: "NZ Site Worker",
};

export function isWorkerStateRegion(
  value: string | null | undefined
): value is WorkerStateRegion {
  if (!value) return false;
  return (WORKER_STATE_REGION_OPTIONS as readonly string[]).includes(value);
}

export function normalizeWorkerStateRegion(
  value: string | null | undefined
): WorkerStateRegion | null {
  const trimmed = value?.trim().toUpperCase();
  if (!trimmed) return null;
  // Legacy / alternate NZ codes used in worker profiles and imports.
  if (trimmed === "NZW" || trimmed === "NEW ZEALAND") return "NZ";
  // Worker profiles store the full state name. Without this, WA never matches
  // and the timesheet export falls through to a Base Hourly-only line.
  if (trimmed === "WESTERN AUSTRALIA" || trimmed === "W.A." || trimmed === "W.A") {
    return "WA";
  }
  return isWorkerStateRegion(trimmed) ? trimmed : null;
}

/** True when the worker region is New Zealand (not an Australian state). */
export function isNewZealandWorkerState(
  value: string | null | undefined
): boolean {
  return normalizeWorkerStateRegion(value) === "NZ";
}

/** Pay-rule template label for UI only (no DB / template module imports). */
export function resolvePayRuleTemplateDisplayName(
  state: string | null | undefined
): string | null {
  const normalized = normalizeWorkerStateRegion(state);
  if (!normalized) return null;
  return STATE_PAY_RULE_TEMPLATE_DISPLAY_NAMES[normalized] ?? null;
}

/** Accept AU (3–4 digit) or NZ (4 digit) postcodes. */
export function isValidWorkerPostcode(
  value: string | null | undefined,
  state?: string | null
): boolean {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return false;
  if (isNewZealandWorkerState(state)) {
    return digits.length === 4;
  }
  return digits.length >= 3 && digits.length <= 4;
}

const CALENDAR_STATE_CODES = [
  "ACT",
  "NSW",
  "QLD",
  "VIC",
  "SA",
  "TAS",
  "NT",
  "WA",
  "NZ",
] as const;

const CALENDAR_STATE_ALIASES: Record<string, string> = {
  "AUSTRALIAN CAPITAL TERRITORY": "ACT",
  "NEW SOUTH WALES": "NSW",
  QUEENSLAND: "QLD",
  VICTORIA: "VIC",
  "SOUTH AUSTRALIA": "SA",
  TASMANIA: "TAS",
  "NORTHERN TERRITORY": "NT",
  "WESTERN AUSTRALIA": "WA",
  "NEW ZEALAND": "NZ",
};

/** Canonical AU/NZ state code for calendar matching (not limited to pay-rule regions). */
export function normalizeCalendarStateCode(
  value: string | null | undefined
): string | null {
  const trimmed = value?.trim().toUpperCase();
  if (!trimmed) return null;
  if (trimmed === "NZW") return "NZ";
  if ((CALENDAR_STATE_CODES as readonly string[]).includes(trimmed)) {
    return trimmed;
  }
  if (CALENDAR_STATE_ALIASES[trimmed]) {
    return CALENDAR_STATE_ALIASES[trimmed];
  }
  for (const code of CALENDAR_STATE_CODES) {
    if (new RegExp(`\\b${code}\\b`).test(trimmed)) return code;
  }
  for (const [name, code] of Object.entries(CALENDAR_STATE_ALIASES)) {
    if (trimmed.includes(name)) return code;
  }
  return trimmed;
}
