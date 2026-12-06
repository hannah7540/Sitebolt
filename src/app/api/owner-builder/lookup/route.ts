import { NextResponse } from "next/server";
import { lookupObVisitorByMobile } from "@/lib/owner-builder/db";
import { canonicalizeAuMobile } from "@/lib/owner-builder/phone";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      siteSlug?: string;
      mobileNumber?: string;
    };
    const siteSlug = String(body.siteSlug ?? OB_DEFAULT_SITE_SLUG).trim() || OB_DEFAULT_SITE_SLUG;
    const mobileNumber = String(body.mobileNumber ?? "").trim();
    if (!canonicalizeAuMobile(mobileNumber)) {
      return NextResponse.json(
        { found: false, error: "Enter a valid mobile number." },
        { status: 400 }
      );
    }

    const result = await lookupObVisitorByMobile({ siteSlug, mobileNumber });
    if (!result.found) {
      return NextResponse.json({ found: false });
    }
    return NextResponse.json({ found: true, profile: result.profile });
  } catch (cause) {
    return NextResponse.json(
      {
        found: false,
        error: cause instanceof Error ? cause.message : "Lookup failed.",
      },
      { status: 500 }
    );
  }
}
