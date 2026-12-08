import { NextResponse } from "next/server";
import { getObSignInById } from "@/lib/owner-builder/db";
import { requireObAdminSession } from "@/lib/owner-builder/session";
import { createObDocumentSignedUrl } from "@/lib/owner-builder/storage";
import { resolveAuthorizedSiteSlug } from "@/lib/owner-builder/tenant";
import type { ObDocumentKind } from "@/lib/owner-builder/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function pathFromRow(
  row: Awaited<ReturnType<typeof getObSignInById>>,
  kind: ObDocumentKind
): string {
  if (!row) return "";
  if (kind === "high_risk") return row.high_risk_licence_photo_url?.trim() || "";
  if (kind === "swms") return row.swms_document_url?.trim() || "";
  return row.white_card_photo_url?.trim() || "";
}

/**
 * Authenticated Owner-Builder admin only (ob_gate_session cookie).
 * Never uses Site-Bolt / supabase.auth. Tenant-scoped by authorized siteSlug.
 */
export async function GET(request: Request) {
  const session = await requireObAdminSession(request);
  if (!session) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const path = String(searchParams.get("path") ?? "").trim();
  const signInId = String(searchParams.get("signInId") ?? "").trim();
  const kind = (String(searchParams.get("kind") ?? "white_card").trim() ||
    "white_card") as ObDocumentKind;
  const requestedSiteSlug = searchParams.get("siteSlug");

  const resolved = resolveAuthorizedSiteSlug(session, requestedSiteSlug);
  if (resolved.error || !resolved.siteSlug) {
    return NextResponse.json(
      { error: resolved.error || "Site not authorized." },
      { status: 403 }
    );
  }

  try {
    let storagePath = path;
    if (!storagePath && signInId) {
      const row = await getObSignInById({
        id: signInId,
        siteSlug: resolved.siteSlug,
      });
      if (!row) {
        return NextResponse.json(
          { error: "Sign-in record not found for this site." },
          { status: 404 }
        );
      }
      storagePath = pathFromRow(row, kind);
    }
    if (!storagePath) {
      return NextResponse.json({ error: "Document path is required." }, { status: 400 });
    }

    // Storage keys are `{siteSlug}/…` — reject cross-tenant paths.
    const expectedPrefix = `${resolved.siteSlug}/`;
    if (!storagePath.startsWith(expectedPrefix)) {
      return NextResponse.json(
        { error: "Document does not belong to the authorized site." },
        { status: 403 }
      );
    }

    // If a raw path was supplied with signInId, still require the sign-in to belong to this site.
    if (path && signInId) {
      const row = await getObSignInById({
        id: signInId,
        siteSlug: resolved.siteSlug,
      });
      if (!row) {
        return NextResponse.json(
          { error: "Sign-in record not found for this site." },
          { status: 404 }
        );
      }
    }

    const result = await createObDocumentSignedUrl(storagePath);
    if (result.error || !result.url) {
      return NextResponse.json(
        { error: result.error || "Failed to create signed URL." },
        { status: 500 }
      );
    }
    return NextResponse.json({
      url: result.url,
      path: storagePath,
      kind,
      siteSlug: resolved.siteSlug,
      isPdf: storagePath.toLowerCase().endsWith(".pdf"),
    });
  } catch (cause) {
    return NextResponse.json(
      {
        error: cause instanceof Error ? cause.message : "Failed to load document.",
      },
      { status: 500 }
    );
  }
}
