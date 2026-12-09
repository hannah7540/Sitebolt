"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Capacitor } from "@capacitor/core";
import { markNativeAppCookie } from "@/lib/native-app";

const NATIVE_MARKETING_START_PATHS = new Set([
  "/",
  "/marketing",
  "/modules",
  "/enquire",
  "/download",
]);

/**
 * Native-shell only. Web browsers never enter this path, so marketing layout
 * on www stays unchanged. Capacitor users are steered toward login / the
 * worker dashboard sandbox (enforced further by NativeAppRouteGuard).
 *
 * Also stamps `capacitor-native` / `capacitor-android|ios` on <html> so CSS
 * can apply Android WebView safe-area fallbacks when env(safe-area-inset-*) is 0.
 */
export default function NativeAppBootstrap() {
  const pathname = usePathname() ?? "";
  const router = useRouter();

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!Capacitor.isNativePlatform()) return;

    const root = document.documentElement;
    root.classList.add("capacitor-native");
    const platform = Capacitor.getPlatform();
    if (platform === "android") {
      root.classList.add("capacitor-android");
      root.classList.remove("capacitor-ios");
    } else if (platform === "ios") {
      root.classList.add("capacitor-ios");
      root.classList.remove("capacitor-android");
    }
    markNativeAppCookie();

    void import("@capacitor/status-bar")
      .then(async ({ StatusBar, Style }) => {
        // Keep the WebView below the system status bar when the plugin allows it.
        await StatusBar.setOverlaysWebView({ overlay: false });
        try {
          await StatusBar.setStyle({ style: Style.Dark });
        } catch {
          // Older plugin builds may not support setStyle — safe to ignore.
        }
        try {
          await StatusBar.setBackgroundColor({ color: "#0f172a" });
        } catch {
          // Optional on some Android WebView builds.
        }
      })
      .catch(() => undefined);

    if (NATIVE_MARKETING_START_PATHS.has(pathname) || pathname.startsWith("/marketing")) {
      router.replace("/login");
    }
  }, [pathname, router]);

  return null;
}
