"use client";

import { usePathname } from "next/navigation";
import BrandingRoot from "@/components/branding/BrandingRoot";
import { shouldSkipAuthRedirect } from "@/lib/public-auth-paths";
import { isPlantPrestartPath } from "@/lib/plant-prestart-url";

/**
 * Password-setup and onboarding routes skip BrandingRoot so they are never
 * wrapped in admin/native guards that bounce to /login.
 */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";

  if (
    typeof window !== "undefined" &&
    (window.location.pathname.includes("/setyourpassword") ||
      window.location.pathname.includes("/reset-password") ||
      window.location.pathname.includes("/onboarding") ||
      window.location.pathname.includes("/guest") ||
      window.location.pathname.includes("/owner-builder") ||
      window.location.pathname.includes("/subcontractor") ||
      isPlantPrestartPath(window.location.pathname))
  ) {
    return <>{children}</>;
  }

  if (
    shouldSkipAuthRedirect(pathname) ||
    pathname.startsWith("/setyourpassword") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/privacy") ||
    pathname.startsWith("/terms") ||
    pathname.startsWith("/download") ||
    pathname.startsWith("/support") ||
    pathname.startsWith("/marketing") ||
    pathname.startsWith("/platform") ||
    pathname.startsWith("/camp-management") ||
    pathname.startsWith("/owner-builder-gate") ||
    pathname.startsWith("/contact") ||
    pathname.startsWith("/modules") ||
    pathname.startsWith("/enquire") ||
    pathname === "/" ||
    pathname.startsWith("/scan/") ||
    pathname.startsWith("/guest") ||
    pathname.startsWith("/owner-builder") ||
    pathname.startsWith("/subcontractor") ||
    isPlantPrestartPath(pathname)
  ) {
    return <>{children}</>;
  }

  return <BrandingRoot>{children}</BrandingRoot>;
}
