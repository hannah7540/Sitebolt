import { NextResponse } from "next/server";
import {
  isAllowedObDocumentMime,
  uploadObDocument,
} from "@/lib/owner-builder/storage";
import type { ObDocumentKind } from "@/lib/owner-builder/types";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 15 * 1024 * 1024;

function parseKind(raw: FormDataEntryValue | null): ObDocumentKind {
  const value = String(raw ?? "white_card").trim();
  if (value === "high_risk" || value === "swms" || value === "white_card") return value;
  return "white_card";
}

/** Public gate upload: images + PDFs into private ob-white-cards bucket via service role. */
export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const siteSlug =
      String(form.get("siteSlug") ?? OB_DEFAULT_SITE_SLUG).trim() || OB_DEFAULT_SITE_SLUG;
    const kind = parseKind(form.get("kind"));
    const file = form.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "File is required." }, { status: 400 });
    }
    if (!isAllowedObDocumentMime(file.type || "")) {
      return NextResponse.json(
        { error: "Only image or PDF files are allowed." },
        { status: 400 }
      );
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "File is too large (max 15MB)." }, { status: 400 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const result = await uploadObDocument({
      siteSlug,
      kind,
      bytes,
      contentType: file.type || "application/octet-stream",
      fileName: file.name,
    });

    if (result.error || !result.path) {
      return NextResponse.json(
        { error: result.error || "Upload failed." },
        { status: 500 }
      );
    }

    return NextResponse.json({ path: result.path, kind });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "Upload failed." },
      { status: 500 }
    );
  }
}
