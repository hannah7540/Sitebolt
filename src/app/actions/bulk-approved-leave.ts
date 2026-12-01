"use server";

import {
  assignBulkApprovedLeave,
  type BulkApprovedLeaveInput,
  type BulkApprovedLeaveResult,
} from "@/lib/bulk-approved-leave";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Worker } from "@/lib/supabase";

type BulkLeaveWorkerInput = Pick<Worker, "id"> & Partial<Worker>;

function toBulkWorker(worker: BulkLeaveWorkerInput): Worker {
  const id = String(worker.id).trim();
  const fullName = String(
    worker.full_name ??
      [worker.first_name, worker.last_name].filter(Boolean).join(" ").trim() ??
      ""
  );

  return {
    ...(worker as Worker),
    id,
    email: String(worker.email ?? ""),
    full_name: fullName,
    assigned_project_ids: Array.isArray(worker.assigned_project_ids)
      ? worker.assigned_project_ids
      : [],
    assigned_project_id: worker.assigned_project_id ?? null,
    project_id: worker.project_id ?? null,
    assigned_project_name: worker.assigned_project_name ?? null,
    project_name: worker.project_name ?? null,
    state: worker.state ?? null,
    trade: worker.trade ?? null,
    status: worker.status ?? "active",
    is_revoked: Boolean(worker.is_revoked),
    is_archived: Boolean(worker.is_archived),
    security_role: worker.security_role ?? "general_worker",
    accounts_access_role: worker.accounts_access_role ?? "disabled",
    can_access_accounts: Boolean(worker.can_access_accounts),
    phone: worker.phone ?? null,
    address_line_1: worker.address_line_1 ?? null,
    address_line_2: worker.address_line_2 ?? null,
    suburb: worker.suburb ?? null,
    postcode: worker.postcode ?? null,
    emergency_contact: worker.emergency_contact ?? null,
    emergency_contact_name: worker.emergency_contact_name ?? null,
    emergency_contact_phone: worker.emergency_contact_phone ?? null,
    emergency_contact_relationship: worker.emergency_contact_relationship ?? null,
    dob: worker.dob ?? null,
    white_card_number: worker.white_card_number ?? null,
    white_card_issue_date: worker.white_card_issue_date ?? null,
    white_card_photo_url: worker.white_card_photo_url ?? null,
    white_card_doc_url: worker.white_card_doc_url ?? null,
    drivers_licence_number: worker.drivers_licence_number ?? null,
    drivers_licence_class: worker.drivers_licence_class ?? null,
    drivers_licence_expiry: worker.drivers_licence_expiry ?? null,
    drivers_licence_photo_url: worker.drivers_licence_photo_url ?? null,
    silica_cert_number: worker.silica_cert_number ?? null,
    silica_cert_issue_date: worker.silica_cert_issue_date ?? null,
    silica_cert_photo_url: worker.silica_cert_photo_url ?? null,
    silica_cert_doc_url: worker.silica_cert_doc_url ?? null,
    voc_details: worker.voc_details ?? null,
    voc_title: worker.voc_title ?? null,
    voc_issuing_org: worker.voc_issuing_org ?? null,
    voc_document_url: worker.voc_document_url ?? null,
    tfn: worker.tfn ?? null,
    bank_bsb: worker.bank_bsb ?? null,
    bank_account_number: worker.bank_account_number ?? null,
    bank_name: worker.bank_name ?? null,
    super_fund: worker.super_fund ?? null,
    super_member_number: worker.super_member_number ?? null,
    super_usi: worker.super_usi ?? null,
    redundancy_fund_name: worker.redundancy_fund_name ?? null,
    redundancy_member_number: worker.redundancy_member_number ?? null,
    induction_signature_url: worker.induction_signature_url ?? null,
    induction_completed_at: worker.induction_completed_at ?? null,
    photo_url: worker.photo_url ?? null,
    created_at: worker.created_at,
  };
}

/**
 * Admin bulk "Add Other Leave" — uses service-role client so inserts for other
 * workers are not blocked by own-row RLS on leave_requests / timesheets.
 */
export async function assignBulkApprovedLeaveAction(
  input: Omit<BulkApprovedLeaveInput, "client" | "workers"> & {
    workers: BulkLeaveWorkerInput[];
  }
): Promise<BulkApprovedLeaveResult> {
  const server = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await server.auth.getUser();

  if (authError || !user) {
    return {
      error: "You must be signed in to add leave from the calendar.",
      created: 0,
      timesheetsCreated: 0,
      leaveRequestsCreated: 0,
      rulesSaved: 0,
    };
  }

  const workers = (input.workers ?? [])
    .filter((worker) => worker?.id)
    .map(toBulkWorker);

  if (!isSupabaseAdminConfigured()) {
    // Fall back to user-scoped server client; migration 207 manager RLS required.
    return assignBulkApprovedLeave({
      ...input,
      workers,
      client: server,
    });
  }

  try {
    const admin = createSupabaseAdminClient();
    return await assignBulkApprovedLeave({
      ...input,
      workers,
      client: admin,
    });
  } catch (cause) {
    const message =
      cause instanceof Error
        ? cause.message
        : "Failed to initialise admin leave writer.";
    return {
      error: message,
      created: 0,
      timesheetsCreated: 0,
      leaveRequestsCreated: 0,
      rulesSaved: 0,
    };
  }
}
