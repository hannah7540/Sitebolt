export const DOCKET_TZ = "Australia/Sydney";

export type DayDocket = {
  id: string;
  organisation_id: string;
  project_id: string;
  worker_id: string;
  docket_number: string;
  docket_date: string;
  work_description: string;
  hours_worked: number | null;
  plant_materials: string | null;
  photo_urls: string[];
  is_signed: boolean;
  client_name: string | null;
  client_signature: string | null;
  signed_at: string | null;
  unsigned_reason: string | null;
  created_at: string;
  project_name?: string | null;
  worker_name?: string | null;
};

export type DayDocketStats = {
  signedToday: number;
  signedLast7Days: number;
  signedLast30Days: number;
  unsignedOpen: number;
};

export type DayDocketFilter =
  | "all"
  | "signed_today"
  | "signed_7"
  | "signed_30"
  | "unsigned";

export type CreateDayDocketInput = {
  projectId: string;
  docketDate?: string;
  workDescription: string;
  hoursWorked?: number | null;
  plantMaterials?: string | null;
  photoUrls?: string[];
  isSigned: boolean;
  clientName?: string | null;
  clientSignature?: string | null;
  unsignedReason?: string | null;
};

function nswParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: DOCKET_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

export function nswTodayIsoDate(now = new Date()): string {
  const p = nswParts(now);
  return `${p.year}-${p.month}-${p.day}`;
}

/** UTC ISO for timestamptz columns (display in NSW separately). */
export function utcNowIso(now = new Date()): string {
  return now.toISOString();
}

export function formatNswDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-AU", {
      timeZone: DOCKET_TZ,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
}

export function asDayDocket(row: Record<string, unknown>): DayDocket {
  const photos = row.photo_urls;
  let photo_urls: string[] = [];
  if (Array.isArray(photos)) {
    photo_urls = photos.map((item) => String(item)).filter(Boolean);
  } else if (typeof photos === "string") {
    try {
      const parsed = JSON.parse(photos) as unknown;
      if (Array.isArray(parsed)) {
        photo_urls = parsed.map((item) => String(item)).filter(Boolean);
      }
    } catch {
      photo_urls = [];
    }
  }

  const hours = row.hours_worked;
  return {
    id: String(row.id),
    organisation_id: String(row.organisation_id ?? ""),
    project_id: String(row.project_id ?? ""),
    worker_id: String(row.worker_id ?? ""),
    docket_number: String(row.docket_number ?? ""),
    docket_date: String(row.docket_date ?? "").slice(0, 10),
    work_description: String(row.work_description ?? ""),
    hours_worked:
      hours == null || hours === ""
        ? null
        : typeof hours === "number"
          ? hours
          : Number(hours),
    plant_materials:
      row.plant_materials == null || String(row.plant_materials).trim() === ""
        ? null
        : String(row.plant_materials),
    photo_urls,
    is_signed: row.is_signed === true,
    client_name:
      row.client_name == null || String(row.client_name).trim() === ""
        ? null
        : String(row.client_name),
    client_signature:
      row.client_signature == null || String(row.client_signature).trim() === ""
        ? null
        : String(row.client_signature),
    signed_at:
      row.signed_at == null || String(row.signed_at).trim() === ""
        ? null
        : String(row.signed_at),
    unsigned_reason:
      row.unsigned_reason == null || String(row.unsigned_reason).trim() === ""
        ? null
        : String(row.unsigned_reason),
    created_at: String(row.created_at ?? ""),
    project_name: row.project_name == null ? null : String(row.project_name),
    worker_name: row.worker_name == null ? null : String(row.worker_name),
  };
}

export function emptyDayDocketStats(): DayDocketStats {
  return {
    signedToday: 0,
    signedLast7Days: 0,
    signedLast30Days: 0,
    unsignedOpen: 0,
  };
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
