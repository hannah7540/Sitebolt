import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import type { ObUserRole } from "@/lib/owner-builder/types";
import { OB_SESSION_COOKIE } from "@/lib/owner-builder/types";

const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export type ObSessionPayload = {
  userId: string;
  username: string;
  role: ObUserRole;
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
    return parsed;
  } catch {
    return null;
  }
}

export function buildObSessionPayload(input: {
  userId: string;
  username: string;
  role: ObUserRole;
}): ObSessionPayload {
  return {
    userId: input.userId,
    username: input.username,
    role: input.role,
    exp: Date.now() + SESSION_TTL_MS,
  };
}

export async function readObSession(): Promise<ObSessionPayload | null> {
  const jar = await cookies();
  return decodeObSession(jar.get(OB_SESSION_COOKIE)?.value);
}

export async function writeObSession(payload: ObSessionPayload): Promise<void> {
  const jar = await cookies();
  jar.set(OB_SESSION_COOKIE, encodeObSession(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/owner-builder",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export async function clearObSession(): Promise<void> {
  const jar = await cookies();
  jar.set(OB_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/owner-builder",
    maxAge: 0,
  });
}
