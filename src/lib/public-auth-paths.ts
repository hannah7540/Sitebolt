import { isPlantPrestartPath } from "@/lib/plant-prestart-url";

export const PUBLIC_AUTH_FLOW_PATHS = [
  "/setyourpassword",
  "/reset-password",
  "/set-password",
  "/update-password",
  "/auth/callback",
  "/auth/confirm",
  "/onboarding",
  "/subcontractor/onboard",
] as const;

export function isSubcontractorOnboardPath(pathname: string): boolean {
  const path = pathname.split("?")[0] || pathname;
  return (
    path === "/onboarding/subcontractor" ||
    path.startsWith("/onboarding/subcontractor/") ||
    path === "/subcontractor/onboard" ||
    path.startsWith("/subcontractor/onboard/")
  );
}

export function isPublicAuthFlowPath(pathname: string): boolean {
  const path = pathname.split("?")[0] || pathname;
  return PUBLIC_AUTH_FLOW_PATHS.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`)
  );
}

/** True when the current URL must never bounce to /login or /admin. */
export function shouldSkipAuthRedirect(pathname?: string | null): boolean {
  if (typeof window !== "undefined") {
    const path = window.location.pathname || "";
    if (
      path.includes("/setyourpassword") ||
      path.includes("/reset-password") ||
      path.includes("/onboarding") ||
      path.includes("/subcontractor/onboard") ||
      path.includes("/auth/confirm") ||
      path.includes("/guest") ||
      path.includes("/owner-builder") ||
      isPlantPrestartPath(path)
    ) {
      return true;
    }
  }

  const path = pathname ?? "";
  return (
    path.includes("/setyourpassword") ||
    path.includes("/reset-password") ||
    path.includes("/onboarding") ||
    path.includes("/subcontractor/onboard") ||
    isExemptFromAuthRedirect(pathname)
  );
}

/** Global auth listeners must never bounce these pages to /login or /admin. */
export function isExemptFromAuthRedirect(pathname?: string | null): boolean {
  const path =
    (pathname ??
      (typeof window !== "undefined" ? window.location.pathname : "")) ||
    "";
  return (
    path.startsWith("/setyourpassword") ||
    path.startsWith("/reset-password") ||
    path.startsWith("/set-password") ||
    path.startsWith("/onboarding") ||
    path.startsWith("/subcontractor/onboard") ||
    path.startsWith("/auth/callback") ||
    path.startsWith("/auth/confirm") ||
    path.startsWith("/privacy") ||
    path.startsWith("/terms") ||
    path.startsWith("/download") ||
    path.startsWith("/support") ||
    path.startsWith("/marketing") ||
    path.startsWith("/platform") ||
    path.startsWith("/camp-management") ||
    path.startsWith("/owner-builder-gate") ||
    path.startsWith("/contact") ||
    path.startsWith("/modules") ||
    path.startsWith("/enquire") ||
    path.startsWith("/scan/") ||
    path.startsWith("/guest") ||
    path.startsWith("/owner-builder") ||
    isPlantPrestartPath(path)
  );
}

export function hasAuthCodeQuery(
  search: string = typeof window !== "undefined" ? window.location.search : ""
): boolean {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search
  );
  return Boolean(params.get("code") || params.get("token_hash"));
}

export function hasAuthHashFragment(
  hash: string = typeof window !== "undefined" ? window.location.hash : ""
): boolean {
  const value = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!value) return false;
  const params = new URLSearchParams(value);
  const type = (params.get("type") ?? "").toLowerCase();
  return Boolean(
    params.get("access_token") ||
      params.get("refresh_token") ||
      type === "recovery" ||
      type === "invite" ||
      type === "magiclink" ||
      type === "signup"
  );
}

export function resetPasswordLocationWithHash(): string {
  if (typeof window === "undefined") return "/reset-password";
  return `/reset-password${window.location.search}${window.location.hash}`;
}
