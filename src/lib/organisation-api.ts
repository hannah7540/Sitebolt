import { DEMO_ORGANISATION_NAME } from "./active-organisation";
import { isDemoOrganisationId, resolveActiveOrganisationId } from "./tenant-scope";

export const ORGANISATION_SELECT_FIELDS =
  "id, company_name, abn, email, phone, address, street_address, logo_url, logo, company_logo, letterhead_url, product_mode";

export const ORGANISATION_SELECT_FIELDS_FALLBACK =
  "id, company_name, abn, email, phone, address, street_address, logo_url, logo, company_logo";

export type OrganisationRow = Record<string, unknown> & {
  id?: string;
  company_name?: string | null;
  name?: string | null;
  abn?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  street_address?: string | null;
  logo_url?: string | null;
  logo?: string | null;
  company_logo?: string | null;
  letterhead_url?: string | null;
  product_mode?: string | null;
  updated_at?: string | null;
};

export interface OrganisationRecord {
  id: string;
  company_name: string;
  abn: string;
  email: string;
  phone: string;
  address: string;
  logo_url: string | null;
  letterhead_url: string | null;
  product_mode?: string | null;
}

function trimOrNull(value: unknown): string | null {
  const trimmed = String(value ?? "").trim();
  return trimmed ? trimmed : null;
}

export function resolveOrganisationLogo(record: OrganisationRow): string | null {
  return (
    trimOrNull(record.logo_url) ??
    trimOrNull(record.logo) ??
    trimOrNull(record.company_logo)
  );
}

export function buildDefaultOrganisationRecord(id?: string): OrganisationRow {
  const orgId = id?.trim() || resolveActiveOrganisationId();
  return {
    id: orgId ?? undefined,
    company_name: isDemoOrganisationId(orgId)
      ? DEMO_ORGANISATION_NAME
      : "SiteBolt Construction Pty Ltd",
    abn: "",
    email: "",
    phone: "",
    address: "",
    logo_url: null,
    updated_at: new Date().toISOString(),
  };
}

export function mapOrganisationResponse(record: OrganisationRow): OrganisationRecord {
  return {
    id: String(record.id ?? ""),
    company_name: String(record.company_name ?? record.name ?? "SiteBolt").trim(),
    abn: String(record.abn ?? "").trim(),
    email: String(record.email ?? "").trim(),
    phone: String(record.phone ?? "").trim(),
    address: String(record.address ?? record.street_address ?? "").trim(),
    logo_url: resolveOrganisationLogo(record),
    letterhead_url: trimOrNull(record.letterhead_url) ?? null,
    product_mode: record.product_mode ? String(record.product_mode) : null,
  };
}

export function normalizeOrganisationSavePayload(
  body: Record<string, unknown>
): Record<string, string | null> {
  const payload: Record<string, string | null> = {
    company_name: String(body.company_name ?? "SiteBolt").trim(),
    abn: String(body.abn ?? "").trim(),
    email: String(body.email ?? "").trim(),
    phone: String(body.phone ?? "").trim(),
    address: String(body.address ?? "").trim(),
    logo_url: trimOrNull(body.logo_url ?? body.logo),
    updated_at: new Date().toISOString(),
  };
  if ("letterhead_url" in body) {
    payload.letterhead_url = trimOrNull(body.letterhead_url);
  }
  return payload;
}

/** @deprecated Use mapOrganisationResponse */
export function mapOrganisationToForm(record: OrganisationRow): OrganisationRecord {
  return mapOrganisationResponse(record);
}
