import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireDocketsSession } from "@/lib/day-dockets-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 12 * 1024 * 1024;
const ALLOWED = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

export async function POST(request: Request) {
  const access = await requireDocketsSession();
  if (!access.ok) return access.response;

  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "File is required." }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "File must be under 12MB." }, { status: 400 });
    }
    const type = file.type || "application/octet-stream";
    if (!ALLOWED.has(type) && !type.startsWith("image/")) {
      return NextResponse.json({ error: "Unsupported file type." }, { status: 400 });
    }

    const ext =
      file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
      (type.includes("pdf") ? "pdf" : "jpg");
    const path = `${access.ctx.organisationId}/${access.ctx.workerId || "user"}/${randomUUID()}.${ext}`;
    const bytes = Buffer.from(await file.arrayBuffer());

    const { error } = await access.ctx.admin.storage.from("day-dockets").upload(path, bytes, {
      contentType: type,
      upsert: false,
    });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const { data: signed, error: signedError } = await access.ctx.admin.storage
      .from("day-dockets")
      .createSignedUrl(path, 60 * 60 * 24 * 365);
    if (signedError || !signed?.signedUrl) {
      return NextResponse.json(
        { error: signedError?.message || "Failed to sign upload URL." },
        { status: 500 }
      );
    }

    return NextResponse.json({ path, url: signed.signedUrl });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "Upload failed." },
      { status: 500 }
    );
  }
}
