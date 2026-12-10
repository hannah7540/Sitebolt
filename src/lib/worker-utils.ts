import { sanitizeWritePayload } from "./form-payload-utils";
import { sanitizeStoredPhoneNumber } from "./sms-phone";
import { resolveApprenticeWriteFields } from "./worker-apprentice";
import { normalizeWorkerStateRegion } from "./worker-state-region";

export type TicketStatus = "valid" | "expires_soon" | "expired" | "unknown";

export const WARNING_DAYS = 30;

/** Build a display full name from first and last name parts. */
export function buildWorkerFullName(
  firstName: string | null | undefined,
  lastName: string | null | undefined
): string {
  return [firstName?.trim(), lastName?.trim()].filter(Boolean).join(" ");
}

/** Persisted worker name columns derived from first/last name inputs. */
export function buildWorkerNameFields(
  firstName: string | null | undefined,
  lastName: string | null | undefined
): {
  first_name: string | null;
  last_name: string | null;
  full_name: string;
  worker_name: string;
} {
  const first_name = firstName?.trim() || null;
  const last_name = lastName?.trim() || null;
  const full_name = buildWorkerFullName(first_name, last_name);
  return {
    first_name,
    last_name,
    full_name,
    worker_name: full_name,
  };
}

export function splitWorkerFullName(fullName?: string | null): {
  firstName: string;
  lastName: string;
} {
  const parts = String(fullName ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
}

/** Name fields that may exist across worker schema variants. */
export type WorkerNameFields = {
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  worker_name?: string | null;
  name?: string | null;
  email?: string | null;
};

/** Resolve a display name from whichever worker name columns exist. */
export function getWorkerDisplayName(
  worker: WorkerNameFields,
  fallback = "Admin Worker"
): string {
  const firstName = worker.first_name?.trim();
  if (firstName) {
    const lastName = worker.last_name?.trim();
    return lastName ? `${firstName} ${lastName}` : firstName;
  }

  for (const candidate of [
    worker.full_name,
    worker.worker_name,
    worker.name,
    worker.email,
  ]) {
    const value = candidate?.trim();
    if (value) return value;
  }

  return fallback;
}

/** Two-letter initials for avatar fallbacks. */
export function getWorkerInitials(
  worker: WorkerNameFields,
  fallback = "?"
): string {
  const firstName = worker.first_name?.trim();
  const lastName = worker.last_name?.trim();

  if (firstName && lastName) {
    return `${firstName[0] ?? ""}${lastName[0] ?? ""}`.toUpperCase();
  }
  if (firstName) {
    return firstName.slice(0, 2).toUpperCase();
  }

  const displayName = getWorkerDisplayName(worker, "");
  if (!displayName) return fallback;

  const parts = displayName.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
  }
  return parts[0].slice(0, 2).toUpperCase();
}

export function daysUntil(dateIso: string | null | undefined): number | null {
  if (!dateIso) return null;
  const target = new Date(dateIso);
  target.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function getTicketStatus(
  expiryDate: string | null | undefined
): TicketStatus {
  const days = daysUntil(expiryDate);
  if (days === null) return "unknown";
  if (days < 0) return "expired";
  if (days <= WARNING_DAYS) return "expires_soon";
  return "valid";
}

export function getTicketBadgeLabel(status: TicketStatus): string {
  switch (status) {
    case "valid":
      return "Valid";
    case "expires_soon":
      return "Expires Soon";
    case "expired":
      return "Expired";
    default:
      return "No Expiry Set";
  }
}

export function computeWorkerStatusFromExpiries(
  expiries: (string | null | undefined)[]
): "active" | "pending_induction" | "expired_ticket" {
  const hasAnyExpiry = expiries.some(Boolean);
  if (!hasAnyExpiry) return "pending_induction";
  const worst = expiries.map(getTicketStatus);
  if (worst.includes("expired")) return "expired_ticket";
  return "active";
}

export type WorkerEmploymentSource = {
  worker_type?: string | null;
  is_subcontractor?: boolean | null;
  subcontractor_id?: string | null;
};

/** True when a worker belongs to a subcontractor company, not internal staff. */
export function isSubcontractorWorker(worker: WorkerEmploymentSource): boolean {
  const workerType = worker.worker_type?.trim();
  if (workerType === "Subcontractor") return true;
  if (worker.is_subcontractor === true || String(worker.is_subcontractor) === "true") {
    return true;
  }
  return Boolean(worker.subcontractor_id?.trim());
}

/** Organisation master list: company employees only. */
export function isCompanyEmployeeWorker(worker: WorkerEmploymentSource): boolean {
  return !isSubcontractorWorker(worker);
}

/** Convert blank date inputs to null for Postgres date columns. */
export function nullIfBlankWorkerDate(
  value: string | null | undefined
): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Convert blank optional text inputs to null for Postgres text columns. */
export function nullIfBlankWorkerText(
  value: string | null | undefined
): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export const WORKER_LEGACY_PAY_RATE_FIELD_KEYS = [
  "hourly_rate",
  "daily_rate",
  "overtime_rate",
  "base_hourly_rate",
] as const;

/** Fields excluded from generic worker insert/update payloads. */
export const WORKER_WRITE_OMIT_FIELD_KEYS = [
  ...WORKER_LEGACY_PAY_RATE_FIELD_KEYS,
  "id",
  "created_at",
  "auth_user_id",
] as const;

// LOCKED: Critical worker invite functionality - do not delete or replace
/** Admins may resend an invite for any worker with an email. Do not add status gates. */
export function canResendWorkerInvite(
  worker: {
    email?: string | null;
    status?: string | null;
    invite_status?: string | null;
    auth_user_id?: string | null;
    onboarding_completed?: boolean | null;
    is_revoked?: boolean;
    is_archived?: boolean;
    deleted_at?: string | null;
    induction_completed_at?: string | null;
  },
  _lastSignInAt?: string | null
): boolean {
  if (worker.status === "deleted" || Boolean(worker.deleted_at)) return false;
  return Boolean(worker.email?.trim());
}

export const WORKER_FIELD_NOT_PROVIDED = "Not provided";

/** Display helper for optional onboarding/profile text fields. */
export function displayWorkerOptionalText(
  value: string | null | undefined
): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : WORKER_FIELD_NOT_PROVIDED;
}

/** Format a 6-digit BSB as `000-000`. Returns null when empty. */
export function formatWorkerBsb(value: string | null | undefined): string | null {
  const raw = value?.trim() ?? "";
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 6) {
    return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  }
  return raw;
}

/** Mask a 6-digit BSB as `•••-123`. Returns null when empty. */
export function maskWorkerBsb(value: string | null | undefined): string | null {
  const formatted = formatWorkerBsb(value);
  if (!formatted) return null;
  const digits = formatted.replace(/\D/g, "");
  if (digits.length === 6) return `•••-${digits.slice(3)}`;
  const visible = formatted.slice(-3);
  return `•••${visible}`;
}

/** Mask a bank account number as `••••1234`. Returns null when empty. */
export function maskWorkerAccountNumber(
  value: string | null | undefined
): string | null {
  const digits = (value ?? "").replace(/\s+/g, "").trim();
  if (!digits) return null;
  const visible = digits.slice(-4);
  return `••••${visible}`;
}

/** Mask a TFN, showing only the last three characters. Returns null when empty. */
export function maskWorkerTaxFileNumber(
  value: string | null | undefined
): string | null {
  const digits = (value ?? "").replace(/\s+/g, "").trim();
  if (!digits) return null;
  const visible = digits.slice(-3);
  return `•••${visible}`;
}

export const WORKER_DATE_FIELD_KEYS = [
  "dob",
  "white_card_issue_date",
  "drivers_licence_expiry",
  "silica_cert_issue_date",
  "induction_completed_at",
] as const;

const WORKER_DATE_FIELD_PATTERN = /(^dob$|_date$|_expiry$)/;

const WORKER_PHONE_FIELD_KEYS = ["phone", "emergency_contact_phone"] as const;

function sanitizeWorkerPhoneFields(
  payload: Record<string, unknown>
): Record<string, unknown> {
  const next = { ...payload };

  for (const key of WORKER_PHONE_FIELD_KEYS) {
    if (!(key in next)) continue;
    const value = next[key];
    if (value == null) {
      next[key] = null;
      continue;
    }
    next[key] = sanitizeStoredPhoneNumber(String(value));
  }

  return next;
}

/** Normalize worker create/update payloads before Supabase insert or update. */
export function sanitizeWorkerWritePayload(
  payload: Record<string, unknown>
): Record<string, unknown> {
  const sanitized = sanitizeWorkerDateFields(
    sanitizeWorkerPhoneFields(
      sanitizeWritePayload(payload, {
        omitKeys: WORKER_WRITE_OMIT_FIELD_KEYS,
        requiredTextKeys: ["first_name", "last_name", "email"],
        dateFieldPattern: WORKER_DATE_FIELD_PATTERN,
      })
    )
  );

  if ("state" in sanitized && sanitized.state != null) {
    const normalized = normalizeWorkerStateRegion(String(sanitized.state));
    if (normalized) sanitized.state = normalized;
  }

  if ("is_apprentice" in sanitized || "apprentice_year" in sanitized) {
    const apprenticeFields = resolveApprenticeWriteFields(
      sanitized.is_apprentice === true,
      sanitized.apprentice_year
    );
    sanitized.is_apprentice = apprenticeFields.is_apprentice;
    sanitized.apprentice_year = apprenticeFields.apprentice_year;
  }

  return sanitized;
}

function isWorkerDateFieldKey(key: string): boolean {
  return (
    WORKER_DATE_FIELD_KEYS.includes(key as (typeof WORKER_DATE_FIELD_KEYS)[number]) ||
    WORKER_DATE_FIELD_PATTERN.test(key)
  );
}

function sanitizeWorkerDateValue(value: unknown): unknown {
  if (typeof value === "string" || value == null) {
    return nullIfBlankWorkerDate(value);
  }
  return value;
}

export function sanitizeWorkerDateFields(
  payload: Record<string, unknown>
): Record<string, unknown> {
  const next = { ...payload };

  for (const [key, value] of Object.entries(next)) {
    if (!isWorkerDateFieldKey(key)) continue;
    next[key] = sanitizeWorkerDateValue(value);
  }

  if (Array.isArray(next.cards_vocs)) {
    next.cards_vocs = next.cards_vocs.map((item) => {
      if (!item || typeof item !== "object") return item;
      const row = { ...(item as Record<string, unknown>) };
      if ("issue_date" in row) {
        row.issue_date = sanitizeWorkerDateValue(row.issue_date);
      }
      if ("expiry_date" in row) {
        row.expiry_date = sanitizeWorkerDateValue(row.expiry_date);
      }
      return row;
    });
  }

  return next;
}
