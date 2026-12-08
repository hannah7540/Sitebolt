import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { resolveActiveOrganisationIdFromCookies } from "@/lib/tenant-scope-server";
import { matchWorkerForAuthUser } from "@/lib/worker-auth-lookup";
import { parseProductMode, DEFAULT_PRODUCT_MODE } from "@/lib/product-mode";
import { A_PLUS_ORGANISATION_ID } from "@/lib/active-organisation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      organisation_id: null,
      product_mode: DEFAULT_PRODUCT_MODE,
    });
  }

  const server = await createSupabaseServerClient();
  const {
    data: { user },
  } = await server.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  const matched = await matchWorkerForAuthUser(admin, user);
  const organisationId =
    (await resolveActiveOrganisationIdFromCookies()) ||
    matched?.organisationId ||
    null;

  if (!organisationId) {
    return NextResponse.json({
      organisation_id: null,
      product_mode: DEFAULT_PRODUCT_MODE,
    });
  }

  // A Plus is always full Site-Bolt.
  if (organisationId === A_PLUS_ORGANISATION_ID) {
    return NextResponse.json({
      organisation_id: organisationId,
      product_mode: DEFAULT_PRODUCT_MODE,
    });
  }

  const { data } = await admin
    .from("organisations")
    .select("product_mode")
    .eq("id", organisationId)
    .maybeSingle();

  return NextResponse.json({
    organisation_id: organisationId,
    product_mode: parseProductMode(
      (data as { product_mode?: string } | null)?.product_mode
    ),
  });
}
