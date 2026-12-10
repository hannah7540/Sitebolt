export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { resolveRequestAuthUser } from "@/lib/auth-request-user";
import { profileApiJson } from "@/lib/profile-api-response";
import { linkWorkerAuthAccount } from "@/lib/worker-auth-email";
import {
  attachSilicaOptional,
  buildFallbackOnboardingRecord,
  ensureWorkerProfileForAuthUser,
  loadWorkerForOnboardingRecord,
  markWorkerAccountActivated,
} from "@/lib/ensure-worker-profile";
import { buildWorkerNameFields, splitWorkerFullName } from "@/lib/worker-utils";
import { assignDefaultPayRuleToWorkerAdmin } from "@/lib/worker-pay-rule-assignment";
import { onWorkerOnboardingCompleted } from "@/lib/services/worker-assignment";
import {
  isNewZealandWorkerState,
  isValidWorkerPostcode,
  normalizeWorkerStateRegion,
} from "@/lib/worker-state-region";
import { sanitizeStoredPhoneNumber } from "@/lib/sms-phone";
import type { WorkerOnboardingFormPayload } from "@/lib/worker-onboarding";
import {
  formatWorkerResidentialAddress,
  normalizeWorkerResidentialAddress,
} from "@/lib/worker-address";
import {
  isValidProfilePhotoUrl,
  PROFILE_PHOTO_API_REQUIRED_MESSAGE,
} from "@/lib/worker-profile-photo-validation";
import {
  firstWorkerValidationMessage,
  workerOnboardingComplianceSchema,
} from "@/lib/validations/worker";
import { expandVocTitles, normalizeSecondaryVocs } from "@/lib/voc-utils";

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nullIfBlank(value: string): string | null {
  return value.trim() ? value.trim() : null;
}

function nullIfBlankDate(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseOnboardingPayload(body: unknown): WorkerOnboardingFormPayload | null {
  if (!body || typeof body !== "object") return null;

  const raw = body as Record<string, unknown>;
  const rawVocs = Array.isArray(raw.vocs) ? raw.vocs : [];

  return {
    fullName: readString(raw.fullName),
    email: readString(raw.email),
    phone: readString(raw.phone),
    addressLine1: readString(raw.addressLine1 ?? raw.address),
    addressLine2: readString(raw.addressLine2),
    suburb: readString(raw.suburb),
    state: readString(raw.state),
    postcode: readString(raw.postcode),
    emergencyContactName: readString(raw.emergencyContactName),
    emergencyContactRelationship: readString(raw.emergencyContactRelationship),
    emergencyContactPhone: readString(raw.emergencyContactPhone),
    bankName: readString(raw.bankName),
    bankBsb: readString(raw.bankBsb),
    bankAccountNumber: readString(raw.bankAccountNumber),
    superFund: readString(raw.superFund),
    superMemberNumber: readString(raw.superMemberNumber),
    tfn: readString(raw.tfn),
    redundancyFundName: readString(raw.redundancyFundName),
    redundancyMemberNumber: readString(raw.redundancyMemberNumber),
    whiteCardNumber: readString(raw.whiteCardNumber),
    whiteCardState: readString(raw.whiteCardState),
    silicaCertNumber: readString(raw.silicaCertNumber),
    silicaCertIssueDate: readString(raw.silicaCertIssueDate),
    driversLicenceNumber: readString(raw.driversLicenceNumber),
    driversLicenceClass: readString(raw.driversLicenceClass),
    driversLicenceExpiry: readString(raw.driversLicenceExpiry),
    photoUrl: readString(raw.photoUrl),
    vocs: rawVocs
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const voc = item as Record<string, unknown>;
        const vocType = readString(voc.voc_type ?? voc.title);
        if (!vocType) return null;
        return {
          title: vocType,
          voc_type: vocType,
          issuing_org: nullIfBlank(readString(voc.issuing_org)),
          issue_date: nullIfBlankDate(readString(voc.issue_date)),
          expiry_date: nullIfBlankDate(readString(voc.expiry_date)),
          document_url: nullIfBlank(readString(voc.document_url)),
          secondary_vocs: normalizeSecondaryVocs(voc.secondary_vocs, vocType),
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null),
  };
}

function validateOnboardingPayload(
  payload: WorkerOnboardingFormPayload,
  worker: {
    organisation_id?: string | null;
    organisation_name?: string | null;
    subcontractor_id?: string | null;
    subcontractor_name?: string | null;
    is_subcontractor?: boolean | null;
  }
): string | null {
  if (!payload.fullName) return "Full name is required.";
  if (!payload.email) return "Email address is required.";
  if (!payload.phone) return "Phone number is required.";
  if (!payload.addressLine1) return "Address line 1 is required.";
  if (!payload.suburb) return "Suburb / city is required.";
  if (!payload.postcode) return "Postal / zip code is required.";
  const workerState = normalizeWorkerStateRegion(payload.state);
  if (!workerState) {
    return "State / Region is required.";
  }
  if (!isValidWorkerPostcode(payload.postcode, workerState)) {
    return isNewZealandWorkerState(workerState)
      ? "Enter a valid 4-digit NZ postcode."
      : "Enter a valid 3 or 4 digit postcode.";
  }
  if (!payload.emergencyContactName) return "Emergency contact name is required.";
  if (!payload.emergencyContactRelationship) {
    return "Emergency contact relationship is required.";
  }
  if (!payload.emergencyContactPhone) return "Emergency contact phone is required.";
  if (!payload.bankName) return "Bank name is required.";
  if (!payload.bankAccountNumber) return "Bank account number is required.";
  // AU-only payroll identifiers — optional for NZ workers.
  if (!isNewZealandWorkerState(workerState)) {
    if (!payload.bankBsb) return "Bank BSB is required.";
    if (!payload.superFund) return "Superannuation fund name is required.";
    if (!payload.superMemberNumber) return "Super member number is required.";
    if (!payload.tfn) return "Tax File Number is required.";
  }
  const compliance = workerOnboardingComplianceSchema.safeParse({
    whiteCardNumber: payload.whiteCardNumber,
    whiteCardState: payload.whiteCardState,
    silicaCertNumber: payload.silicaCertNumber,
    silicaCertIssueDate: payload.silicaCertIssueDate,
    organisationId: worker.organisation_id,
    organisationName: worker.organisation_name,
    subcontractorId: worker.subcontractor_id,
    subcontractorName: worker.subcontractor_name,
    isSubcontractor: worker.is_subcontractor,
  });
  if (!compliance.success) {
    return firstWorkerValidationMessage(compliance.error);
  }
  if (!isValidProfilePhotoUrl(payload.photoUrl)) {
    return PROFILE_PHOTO_API_REQUIRED_MESSAGE;
  }
  return null;
}

async function replaceWorkerVocs(
  admin: SupabaseClient,
  workerId: string,
  vocs: WorkerOnboardingFormPayload["vocs"]
): Promise<string | null> {
  const { error: deleteError } = await admin
    .from("worker_vocs")
    .delete()
    .eq("worker_id", workerId);

  if (deleteError) return deleteError.message;
  if (vocs.length === 0) return null;

  const rows = vocs.flatMap((voc) => {
    const primary = voc.voc_type ?? voc.title;
    return expandVocTitles(primary, voc.secondary_vocs).map((title) => ({
      worker_id: workerId,
      title,
      voc_type: title,
      name: title,
      issuing_org: voc.issuing_org ?? null,
      issue_date: voc.issue_date ?? null,
      expiry_date: voc.expiry_date ?? null,
      document_url: voc.document_url ?? null,
      secondary_vocs: [] as string[],
    }));
  });

  const attempts = [
    rows,
    rows.map(({ name: _name, voc_type: _vocType, ...row }) => row),
    rows.map(({ name: _name, ...row }) => row),
    rows.map(({ secondary_vocs: _secondary, name: _name, voc_type: _vocType, ...row }) => row),
  ];

  for (const payload of attempts) {
    const { error } = await admin.from("worker_vocs").insert(payload);
    if (!error) return null;
    const lower = error.message.toLowerCase();
    if (
      !lower.includes("column") &&
      !lower.includes("schema cache") &&
      !lower.includes("could not find")
    ) {
      return error.message;
    }
  }

  return "Unable to save VOC records.";
}

async function resolveOnboardingWorker(user: User | null) {
  if (!user) {
    return { error: "Not authenticated.", status: 401 as const, worker: null };
  }

  const admin = createSupabaseAdminClient();
  const ensured = await ensureWorkerProfileForAuthUser(admin, user);
  if (ensured.error || !ensured.workerId) {
    return {
      error: ensured.error ?? "Worker profile not found.",
      status: 400 as const,
      worker: null,
    };
  }

  const worker =
    (await loadWorkerForOnboardingRecord(admin, ensured.workerId)) ??
    (await attachSilicaOptional(
      admin,
      buildFallbackOnboardingRecord(ensured.workerId, user)
    ));

  return { error: null, status: 200 as const, worker };
}

export async function GET(req: Request) {
  if (!isSupabaseAdminConfigured()) {
    return profileApiJson(
      { error: "Server configuration error." },
      { status: 500 }
    );
  }

  const user = await resolveRequestAuthUser(req);

  const result = await resolveOnboardingWorker(user);
  if (result.error || !result.worker) {
    return profileApiJson({ error: result.error }, { status: result.status });
  }

  return profileApiJson({ worker: result.worker });
}

export async function POST(req: Request) {
  if (!isSupabaseAdminConfigured()) {
    return profileApiJson(
      { error: "Server configuration error." },
      { status: 500 }
    );
  }

  const user = await resolveRequestAuthUser(req);

  if (!user) {
    return profileApiJson({ error: "Not authenticated." }, { status: 401 });
  }

  const payload = parseOnboardingPayload(await req.json().catch(() => null));
  if (!payload) {
    return profileApiJson({ error: "Invalid request body." }, { status: 400 });
  }

  const resolved = await resolveOnboardingWorker(user);
  if (resolved.error || !resolved.worker) {
    return profileApiJson({ error: resolved.error }, { status: resolved.status });
  }

  const validationError = validateOnboardingPayload(payload, resolved.worker);
  if (validationError) {
    return profileApiJson({ error: validationError }, { status: 400 });
  }

  const workerId = resolved.worker.id;
  const admin = createSupabaseAdminClient();

  let photoUrl = payload.photoUrl.trim();
  if (!isValidProfilePhotoUrl(photoUrl)) {
    const { data: existingWorker } = await admin
      .from("workers")
      .select("photo_url")
      .eq("id", workerId)
      .maybeSingle();
    if (isValidProfilePhotoUrl(existingWorker?.photo_url as string | null | undefined)) {
      photoUrl = String(existingWorker?.photo_url).trim();
    }
  }

  if (!isValidProfilePhotoUrl(photoUrl)) {
    return profileApiJson(
      { error: PROFILE_PHOTO_API_REQUIRED_MESSAGE },
      { status: 400 }
    );
  }

  const { firstName, lastName } = splitWorkerFullName(payload.fullName);
  const nameFields = buildWorkerNameFields(firstName, lastName);

  const workerStateRaw =
    nullIfBlank(payload.whiteCardState) ??
    nullIfBlank(payload.state) ??
    null;
  const workerState = workerStateRaw
    ? normalizeWorkerStateRegion(workerStateRaw) ?? workerStateRaw.trim().toUpperCase()
    : null;

  const residentialAddress = normalizeWorkerResidentialAddress({
    address_line_1: payload.addressLine1,
    address_line_2: payload.addressLine2,
    suburb: payload.suburb,
    postcode: payload.postcode,
  });
  const formattedAddress = formatWorkerResidentialAddress({
    ...residentialAddress,
    state: workerState,
  });

  const { error: updateError } = await admin
    .from("workers")
    .update({
      ...nameFields,
      phone: sanitizeStoredPhoneNumber(payload.phone),
      ...residentialAddress,
      // Legacy freeform column — keep in sync for older readers.
      emergency_contact: formattedAddress || null,
      emergency_contact_name: payload.emergencyContactName,
      emergency_contact_relationship: payload.emergencyContactRelationship,
      emergency_contact_phone: sanitizeStoredPhoneNumber(payload.emergencyContactPhone),
      bank_name: payload.bankName,
      bank_bsb: payload.bankBsb,
      bank_account_number: payload.bankAccountNumber,
      super_fund: payload.superFund,
      super_member_number: payload.superMemberNumber,
      tfn: payload.tfn,
      redundancy_fund_name: nullIfBlank(payload.redundancyFundName),
      redundancy_member_number: nullIfBlank(payload.redundancyMemberNumber),
      white_card_number: nullIfBlank(payload.whiteCardNumber),
      state: workerState,
      silica_cert_number: nullIfBlank(payload.silicaCertNumber),
      silica_cert_issue_date: nullIfBlankDate(payload.silicaCertIssueDate),
      drivers_licence_number: nullIfBlank(payload.driversLicenceNumber),
      drivers_licence_class: nullIfBlank(payload.driversLicenceClass),
      drivers_licence_expiry: nullIfBlankDate(payload.driversLicenceExpiry),
      photo_url: photoUrl,
      updated_at: new Date().toISOString(),
    })
    .eq("id", workerId);

  if (updateError) {
    return profileApiJson({ error: updateError.message }, { status: 400 });
  }

  // Pay rule is never submitted from the form — derive template from worker state/region.
  const payRuleState =
    nullIfBlank(payload.state) ??
    nullIfBlank(payload.whiteCardState) ??
    workerState;
  if (payRuleState) {
    await assignDefaultPayRuleToWorkerAdmin(admin, workerId, payRuleState);
  }

  try {
    await onWorkerOnboardingCompleted(admin, workerId, {
      state: payRuleState ?? workerState,
    });
  } catch (cause) {
    console.warn("[/api/workers/onboarding] auto-assign skipped:", cause);
  }

  const vocError = await replaceWorkerVocs(admin, workerId, payload.vocs);
  if (vocError) {
    return profileApiJson({ error: vocError }, { status: 400 });
  }

  const activationResult = await markWorkerAccountActivated(admin, workerId, {
    completeOnboarding: true,
  });

  if (activationResult.error) {
    return profileApiJson({ error: activationResult.error }, { status: 400 });
  }

  const { data: workerMeta } = await admin
    .from("workers")
    .select("email, security_role")
    .eq("id", workerId)
    .maybeSingle();

  await linkWorkerAuthAccount(admin, {
    workerId,
    authUserId: user.id,
    email: user.email ?? workerMeta?.email ?? resolved.worker.email ?? "",
    fullName: nameFields.full_name,
    securityRole:
      workerMeta && typeof workerMeta.security_role === "string"
        ? workerMeta.security_role
        : null,
  });

  return profileApiJson({ success: true, workerId });
}
