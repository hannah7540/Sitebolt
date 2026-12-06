import { randomUUID } from "crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { OB_WHITE_CARD_BUCKET } from "@/lib/owner-builder/types";

function requireAdmin() {
  if (!isSupabaseAdminConfigured()) {
    throw new Error("Owner-Builder storage is not configured (missing service role).");
  }
  return createSupabaseAdminClient();
}

function extensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("heic") || lower.includes("heif")) return "heic";
  return "jpg";
}

/** Upload a White Card image; returns private storage path (not a public URL). */
export async function uploadObWhiteCard(input: {
  siteSlug: string;
  bytes: Buffer;
  contentType: string;
}): Promise<{ path: string | null; error: string | null }> {
  try {
    const admin = requireAdmin();
    const ext = extensionForMime(input.contentType || "image/jpeg");
    const path = `${input.siteSlug}/${randomUUID()}.${ext}`;
    const { error } = await admin.storage.from(OB_WHITE_CARD_BUCKET).upload(path, input.bytes, {
      contentType: input.contentType || "image/jpeg",
      upsert: false,
    });
    if (error) return { path: null, error: error.message };
    return { path, error: null };
  } catch (cause) {
    return {
      path: null,
      error: cause instanceof Error ? cause.message : "White Card upload failed.",
    };
  }
}

/** Short-lived signed URL for authenticated Owner-Builder admins only. */
export async function createObWhiteCardSignedUrl(
  path: string,
  expiresInSeconds = 60 * 10
): Promise<{ url: string | null; error: string | null }> {
  try {
    const cleaned = String(path ?? "").trim().replace(/^\/+/, "");
    if (!cleaned || cleaned.includes("..")) {
      return { url: null, error: "Invalid White Card path." };
    }
    const admin = requireAdmin();
    const { data, error } = await admin.storage
      .from(OB_WHITE_CARD_BUCKET)
      .createSignedUrl(cleaned, expiresInSeconds);
    if (error) return { url: null, error: error.message };
    return { url: data?.signedUrl ?? null, error: null };
  } catch (cause) {
    return {
      url: null,
      error: cause instanceof Error ? cause.message : "Failed to create signed URL.",
    };
  }
}
