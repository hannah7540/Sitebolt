import { NextResponse } from "next/server";
import { getObSignInById } from "@/lib/owner-builder/db";
import { readObSession } from "@/lib/owner-builder/session";
import { createObWhiteCardSignedUrl } from "@/lib/owner-builder/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Authenticated Owner-Builder admin only: short-lived signed White Card URL. */
export async function GET(request: Request) {
  const session = await readObSession();
  if (!session) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const path = String(searchParams.get("path") ?? "").trim();
  const signInId = String(searchParams.get("signInId") ?? "").trim();

  try {
    let storagePath = path;
    if (!storagePath && signInId) {
      const row = await getObSignInById(signInId);
      storagePath = row?.white_card_photo_url?.trim() || "";
    }
    if (!storagePath) {
      return NextResponse.json({ error: "White Card path is required." }, { status: 400 });
    }

    const result = await createObWhiteCardSignedUrl(storagePath);
    if (result.error || !result.url) {
      return NextResponse.json(
        { error: result.error || "Failed to create signed URL." },
        { status: 500 }
      );
    }
    return NextResponse.json({ url: result.url });
  } catch (cause) {
    return NextResponse.json(
      {
        error: cause instanceof Error ? cause.message : "Failed to load White Card.",
      },
      { status: 500 }
    );
  }
}
