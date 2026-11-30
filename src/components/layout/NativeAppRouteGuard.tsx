"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  isNativeMobileApp,
  markNativeAppCookie,
  resolveNativeWorkerDashboardPath,
} from "@/lib/native-app";
import { shouldRedirectNativePath } from "@/lib/native-app-paths";
import { isStandalonePwa } from "@/lib/pwa-standalone";
import { getStoredWorkerId } from "@/lib/user-session";
import {
  hasAuthHashFragment,
  isPublicAuthFlowPath,
  resetPasswordLocationWithHash,
  shouldSkipAuthRedirect,
} from "@/lib/public-auth-paths";

/**
 * Keeps the Capacitor / installed shell on worker-only routes and sets a cookie
 * so the server proxy can apply the same rules on full page loads.
 * Desktop browsers are unaffected.
 */
export default function NativeAppRouteGuard() {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!isNativeMobileApp()) return;
    markNativeAppCookie();
  }, []);

  useEffect(() => {
    if ((!isNativeMobileApp() && !isStandalonePwa()) || !pathname) return;
    if (isPublicAuthFlowPath(pathname) || shouldSkipAuthRedirect(pathname)) return;
    if (hasAuthHashFragment()) {
      window.location.replace(resetPasswordLocationWithHash());
      return;
    }
    if (!shouldRedirectNativePath(pathname)) return;

    const storedWorkerId = getStoredWorkerId();
    if (storedWorkerId) {
      router.replace(resolveNativeWorkerDashboardPath(storedWorkerId));
      return;
    }
    router.replace("/login");
  }, [pathname, router]);

  return null;
}
