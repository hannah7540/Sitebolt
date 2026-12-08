import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseAdminConfigured } from "@/lib/supabase/env";
import { isSuperAdminAccount } from "@/lib/super-admin";
import { canAccessAdminConsole, normalizeSecurityRole } from "@/lib/security-roles";
import { resolveActiveOrganisationIdFromCookies } from "@/lib/tenant-scope-server";
import { matchWorkerForAuthUser } from "@/lib/worker-auth-lookup";
import {
  addDaysIso,
  asDayDocket,
  emptyDayDocketStats,
  nswTodayIsoDate,
  utcNowIso,
  type CreateDayDocketInput,
  type DayDocket,
  type DayDocketFilter,
  type DayDocketStats,
} from "@/lib/day-dockets";
import { parseProductMode, type ProductMode } from "@/lib/product-mode";
import { NextResponse } from "next/server";

export type DocketsAuthContext = {
  admin: ReturnType<typeof createSupabaseAdminClient>;
  userId: string;
  email: string | null;
  workerId: string | null;
  organisationId: string;
  role: string | null;
  isSuperAdmin: boolean;
  canManage: boolean;
};

export async function requireDocketsSession(): Promise<
  | { ok: true; ctx: DocketsAuthContext }
  | { ok: false; response: NextResponse }
> {
  if (!isSupabaseAdminConfigured()) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Admin client is not configured." }, { status: 503 }),
    };
  }

  const server = await createSupabaseServerClient();
  const {
    data: { user },
  } = await server.auth.getUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const admin = createSupabaseAdminClient();
  const cookieOrgId = await resolveActiveOrganisationIdFromCookies();
  const matched = await matchWorkerForAuthUser(admin, user, {
    activeOrgId: cookieOrgId,
  });
  const organisationId = cookieOrgId || matched?.organisationId || null;

  if (!organisationId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Active organisation is required." },
        { status: 400 }
      ),
    };
  }

  let workerFlag: boolean | null = null;
  if (matched?.workerId) {
    const { data: workerRow } = await admin
      .from("workers")
      .select("is_super_admin, organisation_id, security_role")
      .eq("id", matched.workerId)
      .maybeSingle();
    workerFlag =
      typeof (workerRow as { is_super_admin?: boolean } | null)?.is_super_admin ===
      "boolean"
        ? Boolean((workerRow as { is_super_admin?: boolean }).is_super_admin)
        : null;

    const workerOrg = String(
      (workerRow as { organisation_id?: string } | null)?.organisation_id ?? ""
    ).trim();
    const isSuper = isSuperAdminAccount({
      email: user.email,
      metadata: user.user_metadata as Record<string, unknown>,
      isSuperAdminFlag: workerFlag,
    });
    if (!isSuper && workerOrg && workerOrg !== organisationId) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Organisation mismatch." },
          { status: 403 }
        ),
      };
    }
  }

  const isSuperAdmin = isSuperAdminAccount({
    email: user.email,
    metadata: user.user_metadata as Record<string, unknown>,
    isSuperAdminFlag: workerFlag,
  });
  const role = matched?.securityRole ?? null;
  const canManage = isSuperAdmin || canAccessAdminConsole(normalizeSecurityRole(role));

  return {
    ok: true,
    ctx: {
      admin,
      userId: user.id,
      email: user.email ?? null,
      workerId: matched?.workerId ?? null,
      organisationId,
      role,
      isSuperAdmin,
      canManage,
    },
  };
}

export async function getOrganisationProductMode(
  organisationId: string
): Promise<ProductMode> {
  if (!organisationId || !isSupabaseAdminConfigured()) return "site-bolt";
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("organisations")
    .select("product_mode")
    .eq("id", organisationId)
    .maybeSingle();
  return parseProductMode((data as { product_mode?: string } | null)?.product_mode);
}

async function nextDocketNumber(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  organisationId: string
): Promise<string> {
  const { data, error } = await admin.rpc("next_day_docket_number", {
    p_organisation_id: organisationId,
  });
  if (!error && data) return String(data);

  const { data: rows } = await admin
    .from("day_dockets")
    .select("docket_number")
    .eq("organisation_id", organisationId);
  let max = 0;
  for (const row of rows ?? []) {
    const digits = String((row as { docket_number?: string }).docket_number ?? "").replace(
      /\D/g,
      ""
    );
    const n = Number(digits);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `DKT-${String(max + 1).padStart(4, "0")}`;
}

export async function listDayDockets(input: {
  organisationId: string;
  workerId?: string | null;
  filter?: DayDocketFilter;
  projectId?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
}): Promise<DayDocket[]> {
  const admin = createSupabaseAdminClient();
  let query = admin
    .from("day_dockets")
    .select("*")
    .eq("organisation_id", input.organisationId)
    .order("docket_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (input.workerId) query = query.eq("worker_id", input.workerId);
  if (input.projectId) query = query.eq("project_id", input.projectId);

  const today = nswTodayIsoDate();
  const filter = input.filter ?? "all";
  if (filter === "unsigned") {
    query = query.eq("is_signed", false);
  } else if (filter === "signed_today") {
    query = query.eq("is_signed", true).eq("docket_date", today);
  } else if (filter === "signed_7") {
    query = query
      .eq("is_signed", true)
      .gte("docket_date", addDaysIso(today, -6))
      .lte("docket_date", today);
  } else if (filter === "signed_30") {
    query = query
      .eq("is_signed", true)
      .gte("docket_date", addDaysIso(today, -29))
      .lte("docket_date", today);
  }

  if (input.fromDate) query = query.gte("docket_date", input.fromDate);
  if (input.toDate) query = query.lte("docket_date", input.toDate);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Record<string, unknown>[];
  if (rows.length === 0) return [];

  const projectIds = [...new Set(rows.map((row) => String(row.project_id)))];
  const workerIds = [...new Set(rows.map((row) => String(row.worker_id)))];

  const [{ data: projects }, { data: workers }] = await Promise.all([
    admin
      .from("projects")
      .select("id, project_name, name")
      .eq("organisation_id", input.organisationId)
      .in("id", projectIds),
    admin
      .from("workers")
      .select("id, full_name, first_name, last_name")
      .eq("organisation_id", input.organisationId)
      .in("id", workerIds),
  ]);

  const projectName = new Map<string, string>();
  for (const project of projects ?? []) {
    const row = project as {
      id?: string;
      project_name?: string;
      name?: string;
    };
    projectName.set(
      String(row.id),
      String(row.project_name || row.name || "Project").trim()
    );
  }

  const workerName = new Map<string, string>();
  for (const worker of workers ?? []) {
    const row = worker as {
      id?: string;
      full_name?: string;
      first_name?: string;
      last_name?: string;
    };
    const full =
      String(row.full_name ?? "").trim() ||
      [row.first_name, row.last_name].filter(Boolean).join(" ").trim() ||
      "Worker";
    workerName.set(String(row.id), full);
  }

  return rows.map((row) => ({
    ...asDayDocket(row),
    project_name: projectName.get(String(row.project_id)) ?? null,
    worker_name: workerName.get(String(row.worker_id)) ?? null,
  }));
}

export async function getDayDocketStats(organisationId: string): Promise<DayDocketStats> {
  const admin = createSupabaseAdminClient();
  const today = nswTodayIsoDate();
  const from7 = addDaysIso(today, -6);
  const from30 = addDaysIso(today, -29);

  const { data, error } = await admin
    .from("day_dockets")
    .select("is_signed, docket_date")
    .eq("organisation_id", organisationId)
    .gte("docket_date", from30);

  if (error) throw new Error(error.message);

  const stats = emptyDayDocketStats();
  for (const row of data ?? []) {
    const signed = (row as { is_signed?: boolean }).is_signed === true;
    const date = String((row as { docket_date?: string }).docket_date ?? "").slice(0, 10);
    if (!signed) {
      stats.unsignedOpen += 1;
      continue;
    }
    if (date >= from30 && date <= today) stats.signedLast30Days += 1;
    if (date >= from7 && date <= today) stats.signedLast7Days += 1;
    if (date === today) stats.signedToday += 1;
  }

  // Include unsigned older than 30 days in the alert card.
  const { count } = await admin
    .from("day_dockets")
    .select("id", { count: "exact", head: true })
    .eq("organisation_id", organisationId)
    .eq("is_signed", false);
  stats.unsignedOpen = count ?? stats.unsignedOpen;

  return stats;
}

export async function createDayDocket(input: {
  organisationId: string;
  workerId: string;
  payload: CreateDayDocketInput;
}): Promise<{ docket: DayDocket | null; error: string | null }> {
  const admin = createSupabaseAdminClient();
  const workDescription = String(input.payload.workDescription ?? "").trim();
  const projectId = String(input.payload.projectId ?? "").trim();
  if (!projectId) return { docket: null, error: "Select a project / job." };
  if (!workDescription) return { docket: null, error: "Work description is required." };

  const { data: project } = await admin
    .from("projects")
    .select("id, organisation_id")
    .eq("id", projectId)
    .eq("organisation_id", input.organisationId)
    .maybeSingle();
  if (!project) return { docket: null, error: "Project not found for this company." };

  const { data: worker } = await admin
    .from("workers")
    .select("id, organisation_id")
    .eq("id", input.workerId)
    .eq("organisation_id", input.organisationId)
    .maybeSingle();
  if (!worker) return { docket: null, error: "Worker not found for this company." };

  const isSigned = input.payload.isSigned === true;
  const clientName = String(input.payload.clientName ?? "").trim();
  const clientSignature = String(input.payload.clientSignature ?? "").trim();
  const unsignedReason = String(input.payload.unsignedReason ?? "").trim();

  if (isSigned) {
    if (!clientName) return { docket: null, error: "Client printed name is required." };
    if (!clientSignature.startsWith("data:image/")) {
      return { docket: null, error: "Client signature is required." };
    }
  } else if (!unsignedReason) {
    return { docket: null, error: "Reason for no signature is required." };
  }

  const docketNumber = await nextDocketNumber(admin, input.organisationId);
  const docketDate = String(input.payload.docketDate ?? nswTodayIsoDate()).slice(0, 10);
  const hoursRaw = input.payload.hoursWorked;
  const hours =
    hoursRaw == null || Number.isNaN(Number(hoursRaw)) ? null : Number(hoursRaw);

  const insertPayload = {
    organisation_id: input.organisationId,
    project_id: projectId,
    worker_id: input.workerId,
    docket_number: docketNumber,
    docket_date: docketDate,
    work_description: workDescription,
    hours_worked: Number.isFinite(hours as number) ? hours : null,
    plant_materials: String(input.payload.plantMaterials ?? "").trim() || null,
    photo_urls: Array.isArray(input.payload.photoUrls)
      ? input.payload.photoUrls.filter(Boolean)
      : [],
    is_signed: isSigned,
    client_name: isSigned ? clientName : null,
    client_signature: isSigned ? clientSignature : null,
    signed_at: isSigned ? utcNowIso() : null,
    unsigned_reason: isSigned ? null : unsignedReason,
  };

  const { data, error } = await admin
    .from("day_dockets")
    .insert([insertPayload])
    .select("*")
    .maybeSingle();

  if (error || !data) {
    return { docket: null, error: error?.message || "Failed to create docket." };
  }

  return { docket: asDayDocket(data as Record<string, unknown>), error: null };
}

export async function getDayDocketById(input: {
  organisationId: string;
  id: string;
}): Promise<DayDocket | null> {
  const rows = await listDayDockets({
    organisationId: input.organisationId,
  });
  return rows.find((row) => row.id === input.id) ?? null;
}
