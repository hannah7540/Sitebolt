import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import type {
  ObLookupProfile,
  ObSignIn,
  ObSignInInput,
  ObSiteOption,
  ObSiteSettings,
  ObUser,
  ObUserRole,
  ObVisitorType,
} from "@/lib/owner-builder/types";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";
import {
  auMobileVariants,
  canonicalizeAuMobile,
  mobilesMatchExact,
} from "@/lib/owner-builder/phone";
import { slugifyObSiteSlug } from "@/lib/owner-builder/tenant";

function requireAdmin() {
  if (!isSupabaseAdminConfigured()) {
    throw new Error("Owner-Builder database is not configured (missing service role).");
  }
  return createSupabaseAdminClient();
}

function asUser(row: Record<string, unknown>): ObUser {
  const siteSlugRaw = row.site_slug;
  return {
    id: String(row.id),
    username: String(row.username ?? ""),
    role: String(row.role) as ObUserRole,
    site_slug:
      siteSlugRaw == null || String(siteSlugRaw).trim() === ""
        ? null
        : String(siteSlugRaw).trim(),
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
}

function asSettings(row: Record<string, unknown>): ObSiteSettings {
  return {
    id: String(row.id),
    site_slug: String(row.site_slug ?? OB_DEFAULT_SITE_SLUG),
    site_name: String(row.site_name ?? ""),
    site_address: String(row.site_address ?? ""),
    principal_contractor_name: String(row.principal_contractor_name ?? ""),
    emergency_contact_phone: String(row.emergency_contact_phone ?? ""),
    assembly_point: String(row.assembly_point ?? ""),
    site_rules_text: String(row.site_rules_text ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
}

function asSignIn(row: Record<string, unknown>): ObSignIn {
  return {
    id: String(row.id),
    site_slug: String(row.site_slug ?? OB_DEFAULT_SITE_SLUG),
    visitor_type: String(row.visitor_type) as ObVisitorType,
    full_name: String(row.full_name ?? ""),
    company_name: String(row.company_name ?? ""),
    mobile_number: String(row.mobile_number ?? ""),
    purpose: String(row.purpose ?? ""),
    trade_role: row.trade_role != null ? String(row.trade_role) : null,
    white_card_number:
      row.white_card_number != null ? String(row.white_card_number) : null,
    white_card_photo_url:
      row.white_card_photo_url != null ? String(row.white_card_photo_url) : null,
    high_risk_licence:
      row.high_risk_licence != null ? String(row.high_risk_licence) : null,
    high_risk_licence_photo_url:
      row.high_risk_licence_photo_url != null
        ? String(row.high_risk_licence_photo_url)
        : null,
    emergency_contact_name:
      row.emergency_contact_name != null ? String(row.emergency_contact_name) : null,
    emergency_contact_phone:
      row.emergency_contact_phone != null
        ? String(row.emergency_contact_phone)
        : null,
    swms_acknowledged: Boolean(row.swms_acknowledged),
    swms_document_url:
      row.swms_document_url != null ? String(row.swms_document_url) : null,
    induction_acknowledged: Boolean(row.induction_acknowledged),
    signature_data: row.signature_data != null ? String(row.signature_data) : null,
    sign_in_signature:
      row.sign_in_signature != null
        ? String(row.sign_in_signature)
        : row.signature_data != null
          ? String(row.signature_data)
          : null,
    sign_out_signature:
      row.sign_out_signature != null ? String(row.sign_out_signature) : null,
    signed_in_at: String(row.signed_in_at ?? ""),
    signed_out_at: row.signed_out_at != null ? String(row.signed_out_at) : null,
    auto_signed_out: Boolean(row.auto_signed_out),
  };
}

export async function findObUserByUsername(
  username: string
): Promise<(ObUser & { password_hash: string }) | null> {
  const admin = requireAdmin();
  const needle = username.trim();
  if (!needle) return null;

  const { data, error } = await admin
    .from("ob_users")
    .select("id, username, password_hash, role, site_slug, created_at, updated_at")
    .ilike("username", needle)
    .limit(5);

  if (error) throw new Error(error.message);
  const match = (data ?? []).find(
    (row) => String(row.username ?? "").toLowerCase() === needle.toLowerCase()
  );
  if (!match) return null;
  return {
    ...asUser(match as Record<string, unknown>),
    password_hash: String((match as { password_hash?: string }).password_hash ?? ""),
  };
}

export async function getObUserById(id: string): Promise<ObUser | null> {
  const admin = requireAdmin();
  const { data, error } = await admin
    .from("ob_users")
    .select("id, username, role, site_slug, created_at, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return asUser(data as Record<string, unknown>);
}

export async function listObSiteOptions(): Promise<ObSiteOption[]> {
  const admin = requireAdmin();
  const [{ data: settings, error: settingsError }, { data: owners, error: ownersError }] =
    await Promise.all([
      admin
        .from("ob_site_settings")
        .select("site_slug, site_name, site_address")
        .order("site_name", { ascending: true }),
      admin
        .from("ob_users")
        .select("username, site_slug")
        .eq("role", "owner")
        .not("site_slug", "is", null),
    ]);

  if (settingsError) throw new Error(settingsError.message);
  if (ownersError) throw new Error(ownersError.message);

  const ownerBySlug = new Map<string, string>();
  for (const row of owners ?? []) {
    const slug = String(row.site_slug ?? "").trim();
    if (!slug) continue;
    if (!ownerBySlug.has(slug)) {
      ownerBySlug.set(slug, String(row.username ?? ""));
    }
  }

  return (settings ?? []).map((row) => {
    const site_slug = String(row.site_slug ?? OB_DEFAULT_SITE_SLUG);
    return {
      site_slug,
      site_name: String(row.site_name ?? site_slug),
      site_address: String(row.site_address ?? ""),
      owner_username: ownerBySlug.get(site_slug) ?? null,
    };
  });
}

export async function siteSlugExists(siteSlug: string): Promise<boolean> {
  const admin = requireAdmin();
  const slug = siteSlug.trim();
  if (!slug) return false;
  const { data, error } = await admin
    .from("ob_site_settings")
    .select("id")
    .eq("site_slug", slug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

export async function createObOwnerAccount(input: {
  username: string;
  passwordHash: string;
  siteName: string;
  siteAddress?: string | null;
  preferredSlug?: string | null;
}): Promise<{
  user: ObUser | null;
  settings: ObSiteSettings | null;
  siteSlug: string | null;
  error: string | null;
}> {
  const admin = requireAdmin();
  const username = input.username.trim();
  if (!username) return { user: null, settings: null, siteSlug: null, error: "Username is required." };

  const existing = await findObUserByUsername(username);
  if (existing) {
    return { user: null, settings: null, siteSlug: null, error: "Username is already taken." };
  }

  let siteSlug = slugifyObSiteSlug(input.preferredSlug || `${username}-build`);
  let attempt = 0;
  while (await siteSlugExists(siteSlug)) {
    attempt += 1;
    siteSlug = slugifyObSiteSlug(`${username}-build-${attempt}`);
    if (attempt > 50) {
      return {
        user: null,
        settings: null,
        siteSlug: null,
        error: "Could not allocate a unique site slug.",
      };
    }
  }

  const settingsResult = await upsertObSiteSettings({
    site_slug: siteSlug,
    site_name: input.siteName.trim() || `${username}'s Site`,
    site_address: input.siteAddress?.trim() || "",
    principal_contractor_name: username,
    emergency_contact_phone: "",
    assembly_point: "Front gate assembly point",
    site_rules_text:
      "Site Induction Rules (NSW WHS):\n\n1. Hard hat, hi-vis, and safety boots must be worn in all work areas.\n2. Report to the site supervisor before starting any work.\n3. High-risk work requires a current SWMS and competent persons only.\n4. In an emergency, stop work and assemble at the nominated assembly point.\n5. Sign out at the gate QR when leaving site.",
  });
  if (settingsResult.error || !settingsResult.settings) {
    return {
      user: null,
      settings: null,
      siteSlug: null,
      error: settingsResult.error || "Failed to create site settings.",
    };
  }

  const { data, error } = await admin
    .from("ob_users")
    .insert({
      username,
      password_hash: input.passwordHash,
      role: "owner",
      site_slug: siteSlug,
    })
    .select("id, username, role, site_slug, created_at, updated_at")
    .maybeSingle();

  if (error || !data) {
    await admin.from("ob_site_settings").delete().eq("site_slug", siteSlug);
    return {
      user: null,
      settings: null,
      siteSlug: null,
      error: error?.message || "Failed to create owner user.",
    };
  }

  return {
    user: asUser(data as Record<string, unknown>),
    settings: settingsResult.settings,
    siteSlug,
    error: null,
  };
}

export async function updateObUserPassword(input: {
  userId: string;
  passwordHash: string;
}): Promise<{ error: string | null }> {
  const admin = requireAdmin();
  const { error } = await admin
    .from("ob_users")
    .update({
      password_hash: input.passwordHash,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.userId);
  return { error: error?.message ?? null };
}

export async function getObSiteSettings(
  siteSlug = OB_DEFAULT_SITE_SLUG
): Promise<ObSiteSettings | null> {
  const admin = requireAdmin();
  const { data, error } = await admin
    .from("ob_site_settings")
    .select("*")
    .eq("site_slug", siteSlug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return asSettings(data as Record<string, unknown>);
}

export async function upsertObSiteSettings(
  input: Partial<ObSiteSettings> & { site_slug: string }
): Promise<{ settings: ObSiteSettings | null; error: string | null }> {
  const admin = requireAdmin();
  const payload = {
    site_slug: input.site_slug,
    site_name: input.site_name ?? "Owner-Builder Site",
    site_address: input.site_address ?? "",
    principal_contractor_name: input.principal_contractor_name ?? "",
    emergency_contact_phone: input.emergency_contact_phone ?? "",
    assembly_point: input.assembly_point ?? "",
    site_rules_text: input.site_rules_text ?? "",
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await admin
    .from("ob_site_settings")
    .upsert(payload, { onConflict: "site_slug" })
    .select("*")
    .maybeSingle();

  if (error) return { settings: null, error: error.message };
  return {
    settings: data ? asSettings(data as Record<string, unknown>) : null,
    error: null,
  };
}

/** Privacy-safe returning visitor lookup: exact mobile match, single most recent row. */
export async function lookupObVisitorByMobile(input: {
  siteSlug: string;
  mobileNumber: string;
}): Promise<{ found: false } | { found: true; profile: ObLookupProfile }> {
  const admin = requireAdmin();
  const siteSlug = input.siteSlug || OB_DEFAULT_SITE_SLUG;
  const canonical = canonicalizeAuMobile(input.mobileNumber);
  if (!canonical) return { found: false };

  const variants = auMobileVariants(canonical);
  const { data, error } = await admin
    .from("ob_sign_ins")
    .select(
      "visitor_type, full_name, company_name, mobile_number, trade_role, white_card_number, white_card_photo_url, high_risk_licence, high_risk_licence_photo_url, emergency_contact_name, emergency_contact_phone, signed_in_at"
    )
    .eq("site_slug", siteSlug)
    .in("mobile_number", variants)
    .order("signed_in_at", { ascending: false })
    .limit(25);

  if (error) throw new Error(error.message);

  const match = (data ?? []).find((row) =>
    mobilesMatchExact(String(row.mobile_number ?? ""), canonical)
  );
  if (!match) return { found: false };

  const photo = String(match.white_card_photo_url ?? "").trim();
  const highRiskPhoto = String(match.high_risk_licence_photo_url ?? "").trim();
  return {
    found: true,
    profile: {
      visitor_type: String(match.visitor_type) as ObVisitorType,
      full_name: String(match.full_name ?? ""),
      company_name: String(match.company_name ?? ""),
      mobile_number: String(match.mobile_number ?? ""),
      trade_role: match.trade_role != null ? String(match.trade_role) : null,
      white_card_number:
        match.white_card_number != null ? String(match.white_card_number) : null,
      has_white_card_photo: Boolean(photo),
      high_risk_licence:
        match.high_risk_licence != null ? String(match.high_risk_licence) : null,
      has_high_risk_licence_photo: Boolean(highRiskPhoto),
      emergency_contact_name:
        match.emergency_contact_name != null
          ? String(match.emergency_contact_name)
          : null,
      emergency_contact_phone:
        match.emergency_contact_phone != null
          ? String(match.emergency_contact_phone)
          : null,
    },
  };
}

async function resolveReusableDocPath(input: {
  siteSlug: string;
  mobileNumber: string;
  column: "white_card_photo_url" | "high_risk_licence_photo_url" | "swms_document_url";
}): Promise<string | null> {
  const admin = requireAdmin();
  const variants = auMobileVariants(input.mobileNumber);
  if (variants.length === 0) return null;

  const { data, error } = await admin
    .from("ob_sign_ins")
    .select(`mobile_number, ${input.column}, signed_in_at`)
    .eq("site_slug", input.siteSlug)
    .in("mobile_number", variants)
    .not(input.column, "is", null)
    .order("signed_in_at", { ascending: false })
    .limit(25);

  if (error) throw new Error(error.message);
  const match = (data ?? []).find((row) => {
    const value = String((row as Record<string, unknown>)[input.column] ?? "").trim();
    return (
      mobilesMatchExact(String(row.mobile_number ?? ""), input.mobileNumber) && Boolean(value)
    );
  });
  if (!match) return null;
  return String((match as Record<string, unknown>)[input.column]).trim();
}

export async function createObSignIn(
  input: ObSignInInput
): Promise<{ signIn: ObSignIn | null; error: string | null }> {
  const admin = requireAdmin();
  const mobile = canonicalizeAuMobile(input.mobileNumber) || input.mobileNumber.trim();
  const signInSignature =
    input.signInSignature?.trim() || input.signatureData?.trim() || null;

  const siteSlug = input.siteSlug || OB_DEFAULT_SITE_SLUG;

  let whiteCardPhotoUrl = input.whiteCardPhotoUrl?.trim() || null;
  if (!whiteCardPhotoUrl && input.reuseWhiteCardPhoto) {
    whiteCardPhotoUrl = await resolveReusableDocPath({
      siteSlug,
      mobileNumber: mobile,
      column: "white_card_photo_url",
    });
  }

  let highRiskLicencePhotoUrl = input.highRiskLicencePhotoUrl?.trim() || null;
  if (!highRiskLicencePhotoUrl && input.reuseHighRiskLicencePhoto) {
    highRiskLicencePhotoUrl = await resolveReusableDocPath({
      siteSlug,
      mobileNumber: mobile,
      column: "high_risk_licence_photo_url",
    });
  }

  if (input.visitorType === "contractor" && !whiteCardPhotoUrl) {
    return {
      signIn: null,
      error: "White Card photo is required for contractors.",
    };
  }

  const payload = {
    site_slug: siteSlug,
    visitor_type: input.visitorType,
    full_name: input.fullName.trim(),
    company_name: input.companyName.trim(),
    mobile_number: mobile,
    purpose: input.purpose.trim(),
    trade_role: input.tradeRole?.trim() || null,
    white_card_number: input.whiteCardNumber?.trim() || null,
    white_card_photo_url: whiteCardPhotoUrl,
    high_risk_licence: input.highRiskLicence?.trim() || null,
    high_risk_licence_photo_url: highRiskLicencePhotoUrl,
    emergency_contact_name: input.emergencyContactName?.trim() || null,
    emergency_contact_phone: input.emergencyContactPhone?.trim() || null,
    swms_acknowledged: Boolean(input.swmsAcknowledged),
    swms_document_url: input.swmsDocumentUrl?.trim() || null,
    induction_acknowledged: Boolean(input.inductionAcknowledged),
    signature_data: signInSignature,
    sign_in_signature: signInSignature,
    signed_in_at: new Date().toISOString(),
    signed_out_at: null,
    auto_signed_out: false,
  };

  const { data, error } = await admin
    .from("ob_sign_ins")
    .insert(payload)
    .select("*")
    .maybeSingle();

  if (error) return { signIn: null, error: error.message };
  return {
    signIn: data ? asSignIn(data as Record<string, unknown>) : null,
    error: null,
  };
}

export async function listObOnSite(siteSlug = OB_DEFAULT_SITE_SLUG): Promise<ObSignIn[]> {
  const admin = requireAdmin();
  const { data, error } = await admin
    .from("ob_sign_ins")
    .select("*")
    .eq("site_slug", siteSlug)
    .is("signed_out_at", null)
    .order("signed_in_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => asSignIn(row as Record<string, unknown>));
}

export async function listObSignIns(input: {
  siteSlug?: string;
  fromIso?: string | null;
  toIso?: string | null;
  query?: string | null;
  visitorType?: ObVisitorType | "all" | null;
}): Promise<ObSignIn[]> {
  const admin = requireAdmin();
  let q = admin
    .from("ob_sign_ins")
    .select("*")
    .eq("site_slug", input.siteSlug || OB_DEFAULT_SITE_SLUG)
    .order("signed_in_at", { ascending: false })
    .limit(1000);

  if (input.fromIso) q = q.gte("signed_in_at", input.fromIso);
  if (input.toIso) q = q.lte("signed_in_at", input.toIso);
  if (input.visitorType && input.visitorType !== "all") {
    q = q.eq("visitor_type", input.visitorType);
  }

  const { data, error } = await q;
  if (error) throw new Error(error.message);

  const needle = String(input.query ?? "").trim().toLowerCase();
  const rows = (data ?? []).map((row) => asSignIn(row as Record<string, unknown>));
  if (!needle) return rows;

  return rows.filter((row) => {
    const haystack = [
      row.full_name,
      row.company_name,
      row.mobile_number,
      row.purpose,
      row.trade_role,
      row.visitor_type,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export async function signOutObById(input: {
  id: string;
  siteSlug: string;
  auto?: boolean;
  signOutSignature?: string | null;
}): Promise<{ signIn: ObSignIn | null; error: string | null }> {
  const admin = requireAdmin();
  const siteSlug = input.siteSlug.trim();
  if (!siteSlug) return { signIn: null, error: "Site is required." };

  const patch: Record<string, unknown> = {
    signed_out_at: new Date().toISOString(),
    auto_signed_out: Boolean(input.auto),
  };
  if (input.signOutSignature?.trim()) {
    patch.sign_out_signature = input.signOutSignature.trim();
  }

  const { data, error } = await admin
    .from("ob_sign_ins")
    .update(patch)
    .eq("id", input.id)
    .eq("site_slug", siteSlug)
    .is("signed_out_at", null)
    .select("*")
    .maybeSingle();

  if (error) return { signIn: null, error: error.message };
  return {
    signIn: data ? asSignIn(data as Record<string, unknown>) : null,
    error: data ? null : "Sign-in record not found for this site, or already signed out.",
  };
}

/** Privacy-safe gate sign-out: exact mobile (or last-4 + name) + mandatory signature. */
export async function signOutObFromGate(input: {
  siteSlug: string;
  mobileNumber?: string | null;
  lastFour?: string | null;
  fullName?: string | null;
  signOutSignature?: string | null;
}): Promise<{ signedOut: number; error: string | null }> {
  const admin = requireAdmin();
  const siteSlug = input.siteSlug || OB_DEFAULT_SITE_SLUG;
  const mobileCanonical = canonicalizeAuMobile(input.mobileNumber ?? "");
  const lastFour = String(input.lastFour ?? "").replace(/\D/g, "");
  const fullName = String(input.fullName ?? "").trim().toLowerCase();
  const signOutSignature = String(input.signOutSignature ?? "").trim();

  if (!signOutSignature || !signOutSignature.startsWith("data:image/")) {
    return { signedOut: 0, error: "A sign-out signature is required." };
  }

  if (!mobileCanonical && !(lastFour.length >= 4 && fullName)) {
    return {
      signedOut: 0,
      error: "Enter your mobile number, or last 4 digits plus full name.",
    };
  }

  const { data, error } = await admin
    .from("ob_sign_ins")
    .select("id, full_name, mobile_number")
    .eq("site_slug", siteSlug)
    .is("signed_out_at", null)
    .order("signed_in_at", { ascending: false })
    .limit(200);

  if (error) return { signedOut: 0, error: error.message };

  const matches = (data ?? []).filter((row) => {
    const rowMobile = String(row.mobile_number ?? "");
    const rowName = String(row.full_name ?? "").trim().toLowerCase();
    if (mobileCanonical) {
      return mobilesMatchExact(rowMobile, mobileCanonical);
    }
    const digits = rowMobile.replace(/\D/g, "");
    return digits.endsWith(lastFour) && rowName === fullName;
  });

  if (matches.length === 0) {
    return { signedOut: 0, error: "No open sign-in found for those details." };
  }

  const ids = matches.map((row) => String(row.id));
  const { error: updateError, count } = await admin
    .from("ob_sign_ins")
    .update({
      signed_out_at: new Date().toISOString(),
      auto_signed_out: false,
      sign_out_signature: signOutSignature,
    })
    .in("id", ids)
    .is("signed_out_at", null);

  if (updateError) return { signedOut: 0, error: updateError.message };
  return { signedOut: count ?? ids.length, error: null };
}

export async function deleteObSignIn(input: {
  id: string;
  siteSlug: string;
}): Promise<{ error: string | null }> {
  const admin = requireAdmin();
  const siteSlug = input.siteSlug.trim();
  if (!siteSlug) return { error: "Site is required." };
  const { error, count } = await admin
    .from("ob_sign_ins")
    .delete({ count: "exact" })
    .eq("id", input.id)
    .eq("site_slug", siteSlug);
  if (error) return { error: error.message };
  if (count === 0) return { error: "Sign-in record not found for this site." };
  return { error: null };
}

export async function getObSignInById(input: {
  id: string;
  siteSlug?: string | null;
}): Promise<ObSignIn | null> {
  const admin = requireAdmin();
  let q = admin.from("ob_sign_ins").select("*").eq("id", input.id);
  const siteSlug = String(input.siteSlug ?? "").trim();
  if (siteSlug) q = q.eq("site_slug", siteSlug);
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return asSignIn(data as Record<string, unknown>);
}
