import { NextResponse } from "next/server";
import { createObSignIn } from "@/lib/owner-builder/db";
import { canonicalizeAuMobile } from "@/lib/owner-builder/phone";
import type { ObVisitorType } from "@/lib/owner-builder/types";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const visitorType = String(body.visitorType ?? "") as ObVisitorType;
    const siteSlug =
      String(body.siteSlug ?? OB_DEFAULT_SITE_SLUG).trim() || OB_DEFAULT_SITE_SLUG;
    const fullName = String(body.fullName ?? "").trim();
    const companyName = String(body.companyName ?? "").trim();
    const mobileNumber = String(body.mobileNumber ?? "").trim();
    const purpose = String(body.purpose ?? "").trim();
    const tradeRole = String(body.tradeRole ?? "").trim();
    const whiteCardNumber = String(body.whiteCardNumber ?? "").trim();
    const whiteCardPhotoUrl = String(body.whiteCardPhotoUrl ?? "").trim();
    const reuseWhiteCardPhoto = Boolean(body.reuseWhiteCardPhoto);
    const highRiskLicence = String(body.highRiskLicence ?? "").trim();
    const highRiskLicencePhotoUrl = String(body.highRiskLicencePhotoUrl ?? "").trim();
    const reuseHighRiskLicencePhoto = Boolean(body.reuseHighRiskLicencePhoto);
    const emergencyContactName = String(body.emergencyContactName ?? "").trim();
    const emergencyContactPhone = String(body.emergencyContactPhone ?? "").trim();
    const swmsAcknowledged = Boolean(body.swmsAcknowledged);
    const swmsDocumentUrl = String(body.swmsDocumentUrl ?? "").trim();
    const inductionAcknowledged = Boolean(body.inductionAcknowledged);
    const signInSignature = String(body.signInSignature ?? "").trim();

    if (!["contractor", "visitor", "delivery"].includes(visitorType)) {
      return NextResponse.json({ error: "Select a visitor type." }, { status: 400 });
    }
    if (!fullName) {
      return NextResponse.json({ error: "Full name is required." }, { status: 400 });
    }
    if (!companyName) {
      return NextResponse.json({ error: "Company name is required." }, { status: 400 });
    }
    if (!canonicalizeAuMobile(mobileNumber)) {
      return NextResponse.json({ error: "Mobile number is required." }, { status: 400 });
    }
    if (!purpose) {
      return NextResponse.json({ error: "Purpose of visit is required." }, { status: 400 });
    }
    if (!inductionAcknowledged) {
      return NextResponse.json(
        { error: "You must acknowledge the site induction before signing in." },
        { status: 400 }
      );
    }
    if (!signInSignature || !signInSignature.startsWith("data:image/")) {
      return NextResponse.json(
        { error: "A sign-in signature is required." },
        { status: 400 }
      );
    }

    if (visitorType === "contractor") {
      if (!tradeRole) {
        return NextResponse.json(
          { error: "Trade/role is required for contractors." },
          { status: 400 }
        );
      }
      if (!whiteCardNumber) {
        return NextResponse.json(
          { error: "White Card number is required for contractors." },
          { status: 400 }
        );
      }
      if (!emergencyContactName || !emergencyContactPhone) {
        return NextResponse.json(
          {
            error: "Emergency contact name and phone are required for contractors.",
          },
          { status: 400 }
        );
      }
      if (!whiteCardPhotoUrl && !reuseWhiteCardPhoto) {
        return NextResponse.json(
          { error: "White Card photo is required for contractors." },
          { status: 400 }
        );
      }
    }

    const result = await createObSignIn({
      siteSlug,
      visitorType,
      fullName,
      companyName,
      mobileNumber,
      purpose,
      tradeRole,
      whiteCardNumber,
      whiteCardPhotoUrl: whiteCardPhotoUrl || null,
      reuseWhiteCardPhoto,
      highRiskLicence,
      highRiskLicencePhotoUrl: highRiskLicencePhotoUrl || null,
      reuseHighRiskLicencePhoto,
      emergencyContactName,
      emergencyContactPhone,
      swmsAcknowledged,
      swmsDocumentUrl: swmsDocumentUrl || null,
      inductionAcknowledged,
      signInSignature,
    });

    if (result.error || !result.signIn) {
      return NextResponse.json(
        { error: result.error || "Sign-in failed." },
        { status: 500 }
      );
    }

    return NextResponse.json({ signIn: result.signIn });
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : "Sign-in failed." },
      { status: 500 }
    );
  }
}
