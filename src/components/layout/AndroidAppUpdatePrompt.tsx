"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import {
  checkAndroidAppUpdate,
  dismissAndroidUpdate,
  isNativeAndroidApp,
  openAndroidUpdateDownload,
  wasAndroidUpdateDismissed,
  type AndroidUpdateCheckResult,
} from "@/lib/android-app-update";
import {
  modalBodyClass,
  modalOverlayClass,
  modalShellClass,
  modalStickyFooterClass,
} from "@/lib/ui-classes";

/**
 * Android native shell only: on launch / resume, compare Cap App.getInfo()
 * against /android-version.json and prompt to download a newer APK.
 * Offline or unreachable checks never block the app.
 */
export default function AndroidAppUpdatePrompt() {
  const [result, setResult] = useState<AndroidUpdateCheckResult | null>(null);
  const [visible, setVisible] = useState(false);
  const [opening, setOpening] = useState(false);
  const checkingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const runCheck = useCallback(async () => {
    if (!isNativeAndroidApp() || checkingRef.current) return;
    checkingRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const next = await checkAndroidAppUpdate(controller.signal);
      if (controller.signal.aborted || !next?.updateAvailable) {
        if (!controller.signal.aborted) {
          setResult(null);
          setVisible(false);
        }
        return;
      }

      setResult(next);
      if (next.forceUpdate) {
        setVisible(true);
        return;
      }
      if (wasAndroidUpdateDismissed(next.latest.versionCode)) {
        setVisible(false);
        return;
      }
      setVisible(true);
    } catch {
      // Fail closed — keep using the current app.
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!isNativeAndroidApp()) return;

    void runCheck();

    let removeListener: (() => void) | undefined;
    let cancelled = false;

    void import("@capacitor/app").then(({ App }) => {
      if (cancelled) return;
      void App.addListener("appStateChange", ({ isActive }) => {
        if (isActive) void runCheck();
      }).then((handle) => {
        removeListener = () => void handle.remove();
      });
    });

    return () => {
      cancelled = true;
      abortRef.current?.abort();
      removeListener?.();
    };
  }, [runCheck]);

  const handleLater = () => {
    if (!result || result.forceUpdate) return;
    dismissAndroidUpdate(result.latest.versionCode);
    setVisible(false);
  };

  const handleUpdate = async () => {
    if (!result) return;
    setOpening(true);
    try {
      await openAndroidUpdateDownload(result.latest.downloadUrl);
    } finally {
      setOpening(false);
    }
  };

  if (!visible || !result) return null;

  const { latest, installedVersionName, forceUpdate } = result;

  return (
    <div
      className={modalOverlayClass + " z-[80]"}
      role="dialog"
      aria-modal="true"
      aria-labelledby="android-update-title"
    >
      <div className={modalShellClass + " max-w-md"}>
        <div className={modalBodyClass}>
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-500 text-white">
              <RefreshCw className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0">
              <h2
                id="android-update-title"
                className="text-lg font-semibold text-slate-900"
              >
                Update Available
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
                SiteBolt{" "}
                <span className="font-medium text-slate-900">
                  {latest.versionName}
                </span>{" "}
                is ready to install
                {installedVersionName
                  ? ` (you have ${installedVersionName})`
                  : ""}
                . Download the new APK to update without uninstalling.
              </p>
              {latest.releaseNotes ? (
                <p className="mt-3 text-sm text-slate-500">{latest.releaseNotes}</p>
              ) : null}
            </div>
          </div>
        </div>

        <div className={modalStickyFooterClass + " flex flex-col gap-2 pb-3 sm:flex-row sm:justify-end"}>
          {!forceUpdate ? (
            <button
              type="button"
              onClick={handleLater}
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Later
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void handleUpdate()}
            disabled={opening}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
          >
            <Download className="h-4 w-4" aria-hidden />
            {opening ? "Opening…" : "Download update"}
          </button>
        </div>
      </div>
    </div>
  );
}
