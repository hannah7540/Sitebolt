/** Server-safe native app path rules (no Capacitor imports). */

import { isPlantPrestartPath } from "@/lib/plant-prestart-url";

export const NATIVE_WORKER_HOME_PATH = "/worker-dashboard";

/**
 * Capacitor / installed-app allowlist: worker dashboard + essential worker flows.
 * Full website admin/management surfaces must stay off this list.
 */
export const NATIVE_ALLOWED_PATH_PREFIXES = [
  "/worker-dashboard",
  "/login",
  "/privacy",
  "/terms",
  "/support",
  "/auth/",
  "/accept-invite",
  "/update-password",
  "/setyourpassword",
  "/reset-password",
  "/set-password",
  "/account/",
  "/onboarding",
  "/portal/",
  "/swms",
  "/swms/sign/",
  "/guest",
  "/prestart/",
  "/pre-start/",
  "/plant/",
  "/scan/",
  "/worker/",
] as const;

/** Explicit management / full-site surfaces blocked in the native shell. */
export const NATIVE_BLOCKED_PATH_PREFIXES = [
  "/admin",
  "/projects",
  "/organisation",
  "/accounts",
  "/emails",
  "/sms",
  "/billing",
  "/settings",
  "/dashboard",
  "/select-company",
  "/subcontractor",
  "/marketing",
  "/platform",
  "/camp-management",
  "/contact",
  "/modules",
  "/enquire",
  "/download",
  "/prototype",
  "/owner-builder-gate",
  "/owner-builder/",
] as const;

export const NATIVE_APP_COOKIE = "sitebolt_native";

export function resolveNativeWorkerDashboardPath(
  workerId?: string | null
): string {
  const trimmed = workerId?.trim();
  if (trimmed) {
    return `${NATIVE_WORKER_HOME_PATH}?worker_id=${encodeURIComponent(trimmed)}`;
  }
  return NATIVE_WORKER_HOME_PATH;
}

export function isNativeAllowedPath(pathname: string): boolean {
  if (!pathname) return false;
  if (pathname === NATIVE_WORKER_HOME_PATH) return true;
  if (isPlantPrestartPath(pathname)) return true;
  return NATIVE_ALLOWED_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix)
  );
}

export function isNativeBlockedPath(pathname: string): boolean {
  if (pathname === "/") return true;
  return NATIVE_BLOCKED_PATH_PREFIXES.some(
    (prefix) =>
      pathname === prefix ||
      pathname.startsWith(`${prefix}/`) ||
      pathname.startsWith(prefix)
  );
}

/**
 * Redirect anything that is not an explicit worker-shell path.
 * Desktop/browser never consult this helper.
 */
export function shouldRedirectNativePath(pathname: string): boolean {
  if (isNativeAllowedPath(pathname)) return false;
  return true;
}
