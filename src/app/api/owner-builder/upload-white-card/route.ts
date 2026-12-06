import { NextResponse } from "next/server";
import { uploadObWhiteCard } from "@/lib/owner-builder/storage";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const siteSlug =
      String(form.get("siteSlug") ?? OB_DEFAULT_SITE_SLUG).trim() || OB_DEFAULT_SITE_SLUG;
    const file = form.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "White Card photo file is required." }, { status: 400 });
    }
    if (!file.type.startsWith("image/")) {
      return NextResponse.json({ error: "White Card must be an image file." }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "White Card photo is too large (max 10MB)." }, { status: 400 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const result = await uploadObWhiteCard({
      siteSlug,
      bytes,
      contentType: file.type || "image/jpeg",
    });

    if (result.error || !result.path) {
      return NextResponse.json(
        { error: result.error || "Upload failed." },
        { status: 500 }
      );
    }

    return NextResponse.json({ path: result.path });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "Upload failed." },
      { status: 500 }
    );
  }
}
