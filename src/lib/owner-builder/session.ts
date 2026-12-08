import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import type { ObUserRole } from "@/lib/owner-builder/types";
import { OB_SESSION_COOKIE } from "@/lib/owner-builder/types";

const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

/**
 * Cookie path must be `/` so `/api/owner-builder/*` receives the session.
 * (A path of `/owner-builder` caused "Not authenticated" on admin document APIs.)
 */
const SESSION_COOKIE_PATH = "/";

export type ObSessionPayload = {
  userId: string;
  username: string;
  role: ObUserRole;
  /** Owner: locked site. Master: currently selected site (optional). */
  siteSlug: string | null;
  exp: number;
};

function sessionSecret(): string {
  return (
    process.env.OB_GATE_SESSION_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    "owner-builder-dev-secret"
  );
}

function sign(payloadB64: string): string {
  return createHmac("sha256", sessionSecret()).update(payloadB64).digest("base64url");
}

export function encodeObSession(payload: ObSessionPayload): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${payloadB64}.${sign(payloadB64)}`;
}

export function decodeObSession(token: string | null | undefined): ObSessionPayload | null {
  const raw = String(token ?? "").trim();
  if (!raw || !raw.includes(".")) return null;
  const [payloadB64, signature] = raw.split(".");
  if (!payloadB64 || !signature) return null;

  const expected = sign(payloadB64);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as ObSessionPayload;
    if (!parsed?.userId || !parsed?.username || !parsed?.role || !parsed?.exp) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    if (parsed.role !== "owner" && parsed.role !== "master") return null;
    const siteSlug =
      parsed.siteSlug == null || parsed.siteSlug === ""
        ? null
        : String(parsed.siteSlug).trim() || null;
    if (parsed.role === "owner" && !siteSlug) {
      // Legacy cookies without siteSlug — reject so user re-logins after migration.
      return null;
    }
    return {
      userId: parsed.userId,
      username: parsed.username,
      role: parsed.role,
      siteSlug: parsed.role === "master" ? siteSlug : siteSlug,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function buildObSessionPayload(input: {
  userId: string;
  username: string;
  role: ObUserRole;
  siteSlug?: string | null;
}): ObSessionPayload {
  const siteSlug =
    input.role === "owner"
      ? String(input.siteSlug ?? "").trim() || null
      : input.siteSlug == null || input.siteSlug === ""
        ? null
        : String(input.siteSlug).trim() || null;

  return {
    userId: input.userId,
    username: input.username,
    role: input.role,
    siteSlug,
    exp: Date.now() + SESSION_TTL_MS,
  };
}

/** Parse Owner-Builder session from a Request Cookie header (API routes). */
export function readObSessionFromRequest(request: Request): ObSessionPayload | null {
  const header = request.headers.get("cookie") ?? "";
  if (!header) return null;
  const parts = header.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (name !== OB_SESSION_COOKIE) continue;
    const value = trimmed.slice(eq + 1).trim();
    try {
      return decodeObSession(decodeURIComponent(value));
    } catch {
      return decodeObSession(value);
    }
  }
  return null;
}

export async function readObSession(): Promise<ObSessionPayload | null> {
  const jar = await cookies();
  return decodeObSession(jar.get(OB_SESSION_COOKIE)?.value);
}

/** Prefer request cookie header, then Next cookies() jar. Never uses Site-Bolt auth. */
export async function requireObAdminSession(
  request?: Request
): Promise<ObSessionPayload | null> {
  if (request) {
    const fromRequest = readObSessionFromRequest(request);
    if (fromRequest) return fromRequest;
  }
  return readObSession();
}

export async function writeObSession(payload: ObSessionPayload): Promise<void> {
  const jar = await cookies();
  const value = encodeObSession(payload);
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  const base = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    maxAge,
  };

  // Clear legacy path-scoped cookie that blocked /api/owner-builder access.
  jar.set(OB_SESSION_COOKIE, "", {
    ...base,
    path: "/owner-builder",
    maxAge: 0,
  });

  jar.set(OB_SESSION_COOKIE, value, {
    ...base,
    path: SESSION_COOKIE_PATH,
  });
}

export async function clearObSession(): Promise<void> {
  const jar = await cookies();
  const base = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
  };
  jar.set(OB_SESSION_COOKIE, "", { ...base, path: SESSION_COOKIE_PATH });
  jar.set(OB_SESSION_COOKIE, "", { ...base, path: "/owner-builder" });
}
