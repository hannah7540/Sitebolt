import { NextResponse } from "next/server";
import JSZip from "jszip";
import { listObSignIns } from "@/lib/owner-builder/db";
import { requireObAdminSession } from "@/lib/owner-builder/session";
import { downloadObDocument } from "@/lib/owner-builder/storage";
import { resolveAuthorizedSiteSlug } from "@/lib/owner-builder/tenant";
import type { ObVisitorType } from "@/lib/owner-builder/types";
import { obDocumentFileName } from "@/lib/owner-builder/zip-names";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ZipEntry = {
  folder: "White_Cards" | "High_Risk_Licences" | "SWMS";
  path: string;
  signedInAt: string;
  fullName: string;
  companyName: string;
};

export async function GET(request: Request) {
  const session = await requireObAdminSession(request);
  if (!session) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const resolved = resolveAuthorizedSiteSlug(session, searchParams.get("siteSlug"));
    if (resolved.error || !resolved.siteSlug) {
      return NextResponse.json(
        { error: resolved.error || "Site not authorized." },
        { status: 403 }
      );
    }

    const fromIso = searchParams.get("fromIso");
    const toIso = searchParams.get("toIso");
    const query = searchParams.get("query");
    const visitorTypeRaw = String(searchParams.get("visitorType") ?? "all");
    const visitorType =
      visitorTypeRaw === "contractor" ||
      visitorTypeRaw === "visitor" ||
      visitorTypeRaw === "delivery" ||
      visitorTypeRaw === "all"
        ? (visitorTypeRaw as ObVisitorType | "all")
        : "all";

    const rows = await listObSignIns({
      siteSlug: resolved.siteSlug,
      fromIso,
      toIso,
      query,
      visitorType,
    });

    const entries: ZipEntry[] = [];
    const seenPaths = new Set<string>();

    for (const row of rows) {
      if (row.site_slug !== resolved.siteSlug) continue;
      const common = {
        signedInAt: row.signed_in_at,
        fullName: row.full_name,
        companyName: row.company_name,
      };
      const candidates: Array<{ folder: ZipEntry["folder"]; path: string | null }> = [
        { folder: "White_Cards", path: row.white_card_photo_url },
        { folder: "High_Risk_Licences", path: row.high_risk_licence_photo_url },
        { folder: "SWMS", path: row.swms_document_url },
      ];
      for (const candidate of candidates) {
        const path = candidate.path?.trim() || "";
        if (!path || seenPaths.has(path)) continue;
        seenPaths.add(path);
        entries.push({ folder: candidate.folder, path, ...common });
      }
    }

    if (entries.length === 0) {
      return NextResponse.json(
        { error: "No documents found for the selected filters." },
        { status: 404 }
      );
    }

    const zip = new JSZip();
    const usedNames = new Set<string>();

    for (const entry of entries) {
      const downloaded = await downloadObDocument(entry.path);
      if (downloaded.error || !downloaded.bytes) continue;

      let fileName = obDocumentFileName({
        signedInAt: entry.signedInAt,
        fullName: entry.fullName,
        companyName: entry.companyName,
        storagePath: entry.path,
      });
      let key = `${entry.folder}/${fileName}`;
      let n = 2;
      while (usedNames.has(key)) {
        const dot = fileName.lastIndexOf(".");
        const base = dot >= 0 ? fileName.slice(0, dot) : fileName;
        const ext = dot >= 0 ? fileName.slice(dot) : "";
        fileName = `${base}_${n}${ext}`;
        key = `${entry.folder}/${fileName}`;
        n += 1;
      }
      usedNames.add(key);
      zip.file(key, downloaded.bytes);
    }

    if (usedNames.size === 0) {
      return NextResponse.json(
        { error: "Documents could not be downloaded from storage." },
        { status: 500 }
      );
    }

    const archive = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });

    const stamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(new Uint8Array(archive), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="owner-builder-documents-${resolved.siteSlug}-${stamp}.zip"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (cause) {
    return NextResponse.json(
      {
        error: cause instanceof Error ? cause.message : "ZIP export failed.",
      },
      { status: 500 }
    );
  }
}
