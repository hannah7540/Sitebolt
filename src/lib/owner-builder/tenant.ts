import type { ObSessionPayload } from "@/lib/owner-builder/session";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";

/** URL-safe site slug from a username / site name. */
export function slugifyObSiteSlug(raw: string): string {
  const base = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (!base) return "site";
  if (base === "owner-builder" || base === "admin" || base === "login") {
    return `${base}-build`;
  }
  return base;
}

/**
 * Strict tenant resolution for admin loaders and /api/owner-builder/* admin routes.
 * Owners are always locked to their session.siteSlug (request overrides ignored).
 * Masters may select a site; default to main-site when unspecified.
 */
export function resolveAuthorizedSiteSlug(
  session: ObSessionPayload,
  requestedSiteSlug?: string | null
): { siteSlug: string; error: string | null } {
  if (session.role === "owner") {
    const locked = String(session.siteSlug ?? "").trim();
    if (!locked) {
      return {
        siteSlug: "",
        error: "Owner account is not assigned to a site.",
      };
    }
    return { siteSlug: locked, error: null };
  }

  if (session.role === "master") {
    const requested = String(requestedSiteSlug ?? "").trim();
    if (requested) return { siteSlug: requested, error: null };
    const fromSession = String(session.siteSlug ?? "").trim();
    if (fromSession) return { siteSlug: fromSession, error: null };
    return { siteSlug: OB_DEFAULT_SITE_SLUG, error: null };
  }

  return { siteSlug: "", error: "Not authorized." };
}
