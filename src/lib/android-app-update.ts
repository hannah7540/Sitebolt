/** Published latest Android build metadata (served from /android-version.json). */
export type AndroidVersionManifest = {
  versionCode: number;
  versionName: string;
  downloadUrl: string;
  downloadPageUrl?: string;
  forceUpdate?: boolean;
  releaseNotes?: string;
};

export type AndroidUpdateCheckResult = {
  updateAvailable: boolean;
  forceUpdate: boolean;
  installedVersionCode: number;
  installedVersionName: string;
  latest: AndroidVersionManifest;
};

const DEFAULT_MANIFEST_PATH = "/android-version.json";
const DISMISS_STORAGE_KEY = "sitebolt_android_update_dismissed_vc";

const FALLBACK_MANIFEST: AndroidVersionManifest = {
  versionCode: 0,
  versionName: "0",
  downloadUrl: "https://www.site-bolt.com.au/sitebolt.apk",
  downloadPageUrl: "https://www.site-bolt.com.au/download",
  forceUpdate: false,
};

export function isNativeAndroidApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    // Avoid a top-level Capacitor import so server components can parse the
    // version manifest without pulling native plugins into the RSC bundle.
    const cap = (
      window as Window & {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          getPlatform?: () => string;
        };
      }
    ).Capacitor;
    if (cap?.isNativePlatform?.() && cap.getPlatform?.() === "android") {
      return true;
    }
  } catch {
    // Fall through.
  }
  return false;
}

function toPositiveInt(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number.parseInt(value, 10)
        : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

export function parseAndroidVersionManifest(
  raw: unknown
): AndroidVersionManifest | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const versionCode = toPositiveInt(row.versionCode);
  const versionName = String(row.versionName ?? "").trim();
  const downloadUrl = String(row.downloadUrl ?? "").trim();
  if (versionCode == null || !versionName || !downloadUrl) return null;

  return {
    versionCode,
    versionName,
    downloadUrl,
    downloadPageUrl: String(row.downloadPageUrl ?? "").trim() || undefined,
    forceUpdate: Boolean(row.forceUpdate),
    releaseNotes: String(row.releaseNotes ?? "").trim() || undefined,
  };
}

/** Absolute URL for the version JSON (works on app.* and www.* hosts). */
export function resolveAndroidVersionManifestUrl(
  path: string = DEFAULT_MANIFEST_PATH
): string {
  if (typeof window === "undefined") return path;
  try {
    const url = new URL(path, window.location.origin);
    url.searchParams.set("_", String(Date.now()));
    return url.toString();
  } catch {
    return `${path}?_=${Date.now()}`;
  }
}

export async function fetchAndroidVersionManifest(
  signal?: AbortSignal
): Promise<AndroidVersionManifest | null> {
  try {
    const response = await fetch(resolveAndroidVersionManifestUrl(), {
      method: "GET",
      cache: "no-store",
      signal,
    });
    if (!response.ok) return null;
    const json: unknown = await response.json();
    return parseAndroidVersionManifest(json);
  } catch {
    return null;
  }
}

export async function getInstalledAndroidAppInfo(): Promise<{
  versionCode: number;
  versionName: string;
} | null> {
  if (!isNativeAndroidApp()) return null;
  try {
    const { App } = await import("@capacitor/app");
    const info = await App.getInfo();
    const versionCode = toPositiveInt(info.build) ?? 0;
    const versionName = String(info.version ?? "").trim() || "0";
    return { versionCode, versionName };
  } catch {
    return null;
  }
}

/**
 * Compare installed build to published manifest.
 * Returns null when not Android, offline, or check fails (never throws).
 */
export async function checkAndroidAppUpdate(
  signal?: AbortSignal
): Promise<AndroidUpdateCheckResult | null> {
  if (!isNativeAndroidApp()) return null;

  const [installed, latest] = await Promise.all([
    getInstalledAndroidAppInfo(),
    fetchAndroidVersionManifest(signal),
  ]);

  if (!installed || !latest) return null;

  return {
    updateAvailable: latest.versionCode > installed.versionCode,
    forceUpdate: Boolean(latest.forceUpdate),
    installedVersionCode: installed.versionCode,
    installedVersionName: installed.versionName,
    latest: latest ?? FALLBACK_MANIFEST,
  };
}

export function wasAndroidUpdateDismissed(latestVersionCode: number): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    const dismissed = toPositiveInt(raw);
    return dismissed != null && dismissed >= latestVersionCode;
  } catch {
    return false;
  }
}

export function dismissAndroidUpdate(latestVersionCode: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DISMISS_STORAGE_KEY, String(latestVersionCode));
  } catch {
    // Ignore quota / private mode failures.
  }
}

/** Open the APK / download page outside the WebView when possible. */
export async function openAndroidUpdateDownload(url: string): Promise<void> {
  const trimmed = String(url ?? "").trim();
  if (!trimmed) return;

  try {
    // External https download — intentional absolute URL (not in-app routing).
    const opened = window.open(trimmed, "_blank", "noopener,noreferrer");
    if (opened) return;
  } catch {
    // Fall through to anchor click.
  }

  try {
    const anchor = document.createElement("a");
    anchor.href = trimmed;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch {
    // Fail safely — caller already showed the URL context.
  }
}
