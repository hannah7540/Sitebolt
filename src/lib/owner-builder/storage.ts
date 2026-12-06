import { randomUUID } from "crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import type { ObDocumentKind } from "@/lib/owner-builder/types";
import { OB_DOCUMENTS_BUCKET } from "@/lib/owner-builder/types";

function requireAdmin() {
  if (!isSupabaseAdminConfigured()) {
    throw new Error("Owner-Builder storage is not configured (missing service role).");
  }
  return createSupabaseAdminClient();
}

function extensionForMime(mime: string, fileName?: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("pdf") || fileName?.toLowerCase().endsWith(".pdf")) return "pdf";
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("heic") || lower.includes("heif")) return "heic";
  return "jpg";
}

function folderForKind(kind: ObDocumentKind): string {
  if (kind === "high_risk") return "high-risk";
  if (kind === "swms") return "swms";
  return "white-cards";
}

export function isAllowedObDocumentMime(mime: string): boolean {
  const lower = String(mime ?? "").toLowerCase();
  return lower.startsWith("image/") || lower === "application/pdf";
}

/** Upload a private Owner-Builder document; returns storage path (not a public URL). */
export async function uploadObDocument(input: {
  siteSlug: string;
  kind: ObDocumentKind;
  bytes: Buffer;
  contentType: string;
  fileName?: string;
}): Promise<{ path: string | null; error: string | null }> {
  try {
    const admin = requireAdmin();
    const contentType = input.contentType || "application/octet-stream";
    if (!isAllowedObDocumentMime(contentType)) {
      return { path: null, error: "Only images and PDF files are allowed." };
    }
    const ext = extensionForMime(contentType, input.fileName);
    const path = `${input.siteSlug}/${folderForKind(input.kind)}/${randomUUID()}.${ext}`;
    const { error } = await admin.storage.from(OB_DOCUMENTS_BUCKET).upload(path, input.bytes, {
      contentType,
      upsert: false,
    });
    if (error) return { path: null, error: error.message };
    return { path, error: null };
  } catch (cause) {
    return {
      path: null,
      error: cause instanceof Error ? cause.message : "Document upload failed.",
    };
  }
}

/** @deprecated Prefer uploadObDocument — kept for existing White Card callers. */
export async function uploadObWhiteCard(input: {
  siteSlug: string;
  bytes: Buffer;
  contentType: string;
}): Promise<{ path: string | null; error: string | null }> {
  return uploadObDocument({
    siteSlug: input.siteSlug,
    kind: "white_card",
    bytes: input.bytes,
    contentType: input.contentType,
  });
}

/** Short-lived signed URL via service role (private bucket). */
export async function createObDocumentSignedUrl(
  path: string,
  expiresInSeconds = 60 * 10
): Promise<{ url: string | null; error: string | null }> {
  try {
    const cleaned = String(path ?? "").trim().replace(/^\/+/, "");
    if (!cleaned || cleaned.includes("..")) {
      return { url: null, error: "Invalid document path." };
    }
    const admin = requireAdmin();
    const { data, error } = await admin.storage
      .from(OB_DOCUMENTS_BUCKET)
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

export async function createObWhiteCardSignedUrl(
  path: string,
  expiresInSeconds = 60 * 10
): Promise<{ url: string | null; error: string | null }> {
  return createObDocumentSignedUrl(path, expiresInSeconds);
}

/** Download a private object as bytes via service role. */
export async function downloadObDocument(
  path: string
): Promise<{ bytes: Buffer | null; contentType: string | null; error: string | null }> {
  try {
    const cleaned = String(path ?? "").trim().replace(/^\/+/, "");
    if (!cleaned || cleaned.includes("..")) {
      return { bytes: null, contentType: null, error: "Invalid document path." };
    }
    const admin = requireAdmin();
    const { data, error } = await admin.storage.from(OB_DOCUMENTS_BUCKET).download(cleaned);
    if (error || !data) {
      return { bytes: null, contentType: null, error: error?.message || "Download failed." };
    }
    const bytes = Buffer.from(await data.arrayBuffer());
    return {
      bytes,
      contentType: data.type || null,
      error: null,
    };
  } catch (cause) {
    return {
      bytes: null,
      contentType: null,
      error: cause instanceof Error ? cause.message : "Download failed.",
    };
  }
}

export function extensionFromStoragePath(path: string): string {
  const base = path.split("/").pop() || "file";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "bin";
  return base.slice(dot + 1).toLowerCase() || "bin";
}
