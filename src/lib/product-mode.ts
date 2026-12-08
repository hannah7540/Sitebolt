export const PRODUCT_MODES = ["site-bolt", "dockets-only"] as const;

export type ProductMode = (typeof PRODUCT_MODES)[number];

export const DEFAULT_PRODUCT_MODE: ProductMode = "site-bolt";
export const DOCKETS_ONLY_HOME_PATH = "/dockets";
export const SITE_BOLT_HOME_PATH = "/projects";

export function parseProductMode(value: unknown): ProductMode {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();
  if (raw === "dockets-only" || raw === "dockets_only" || raw === "dockets") {
    return "dockets-only";
  }
  return "site-bolt";
}

export function isDocketsOnlyMode(value: unknown): boolean {
  return parseProductMode(value) === "dockets-only";
}

export function homePathForProductMode(mode: ProductMode | null | undefined): string {
  return mode === "dockets-only" ? DOCKETS_ONLY_HOME_PATH : SITE_BOLT_HOME_PATH;
}

export const PRODUCT_MODE_OPTIONS: Array<{
  id: ProductMode;
  label: string;
  description: string;
}> = [
  {
    id: "site-bolt",
    label: "Site-Bolt (Full Workforce & Payroll)",
    description: "Projects, timesheets, SWMS, plant, accounts, and full admin navigation.",
  },
  {
    id: "dockets-only",
    label: "Dockets Only",
    description: "Streamlined day dockets, projects, workers, reports, and company branding.",
  },
];
