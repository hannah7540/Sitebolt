import { NextResponse } from "next/server";
import { signOutObFromGate } from "@/lib/owner-builder/db";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      siteSlug?: string;
      mobileNumber?: string | null;
      lastFour?: string | null;
      fullName?: string | null;
      signOutSignature?: string | null;
    };

    const result = await signOutObFromGate({
      siteSlug: String(body.siteSlug ?? OB_DEFAULT_SITE_SLUG).trim() || OB_DEFAULT_SITE_SLUG,
      mobileNumber: body.mobileNumber,
      lastFour: body.lastFour,
      fullName: body.fullName,
      signOutSignature: body.signOutSignature,
    });

    if (result.error) {
      return NextResponse.json(
        { signedOut: 0, error: result.error },
        { status: 400 }
      );
    }

    return NextResponse.json({ signedOut: result.signedOut, error: null });
  } catch (cause) {
    return NextResponse.json(
      {
        signedOut: 0,
        error: cause instanceof Error ? cause.message : "Sign-out failed.",
      },
      { status: 500 }
    );
  }
}
