"use client";

import { useEffect, useMemo, useRef, useState, type HTMLAttributes } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Camera,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  Phone,
  Save,
  Trash2,
  Unlink,
} from "lucide-react";
import type { DbProject } from "@/lib/project-resolver";
import type { Worker, WorkerVoc } from "@/lib/supabase";
import {
  fetchWorkerVocs,
  getWorkerAssignedProjectIds,
  insertWorkerVocs,
  isWorkerDeleted,
  isWorkerRevoked,
  updateWorker,
  updateWorkerSecurityRole,
  updateWorkerStatusFromVocs,
  updateWorkerVoc,
} from "@/lib/supabase";
import { requestWorkerRevokeAccess } from "@/lib/worker-revoke-client";
import { requestWorkerSoftDelete } from "@/lib/worker-delete-client";
import {
  applyUnassignedWorkerFields,
  requestWorkerUnassignAll,
} from "@/lib/worker-unassign-client";
import { setWorkerProjectAssignments } from "@/lib/project-assignments";
import {
  hydrateCardsVocsFromWorker,
  parseCardsVocs,
  serializeCardsVocs,
  splitWorkerName,
  type WorkerCardVocEntry,
} from "@/lib/worker-cards-vocs";
import {
  VOC_OTHER_UNSPECIFIED_ERROR,
  getVocStoredType,
  isVocTypeComplete,
} from "@/lib/voc-utils";
import {
  firstWorkerValidationMessage,
  workerVocFormSchema,
} from "@/lib/validations/worker";
import {
  buildWorkerFullName,
  formatWorkerBsb,
  maskWorkerAccountNumber,
  maskWorkerTaxFileNumber,
} from "@/lib/worker-utils";
import {
  assignDefaultPayRuleToWorker,
  resolvePayRuleTemplateNameForWorker,
  resolveTravelPayrollCategory,
} from "@/lib/worker-pay-rule-assignment";
import WorkerAssignedProjectsPicker from "@/components/organisation/WorkerAssignedProjectsPicker";
import WorkerCardsVocsEditor, {
  type WorkerCardsVocsEditorHandle,
} from "@/components/workers/WorkerCardsVocsEditor";
import StateRegionSelector from "@/components/workers/StateRegionSelector";
import WorkerInductionsTab from "@/components/workers/WorkerInductionsTab";
import WorkerPhotoEditModal from "@/components/workers/WorkerPhotoEditModal";
import WorkerProfileAvatar from "@/components/ui/WorkerProfileAvatar";
import WorkerStateRegionBadge from "@/components/workers/WorkerStateRegionBadge";
import WorkerApprenticeBadge from "@/components/workers/WorkerApprenticeBadge";
import WorkerApprenticeFields from "@/components/workers/WorkerApprenticeFields";
import WorkerCompanyVehicleFields from "@/components/workers/WorkerCompanyVehicleFields";
import WorkerSecurityRoleSelect from "@/components/workers/WorkerSecurityRoleSelect";
import {
  apprenticeYearRequiredMessage,
  normalizeApprenticeYear,
  resolveApprenticeWriteFields,
  type ApprenticeYear,
} from "@/lib/worker-apprentice";
import { ResendInviteButton } from "@/components/workers/ResendInviteButton";
import DeleteWorkerConfirmModal from "@/components/workers/DeleteWorkerConfirmModal";
import Toast from "@/components/ui/Toast";
import { useFormToast } from "@/hooks/useFormToast";
import {
  normalizeSecurityRole,
  type SecurityRole,
} from "@/lib/security-roles";
import { cn } from "@/lib/utils";
import { inputClass, labelClass, sectionClass } from "@/lib/ui-classes";
import {
  normalizeWorkerStateRegion,
  type WorkerStateRegion,
} from "@/lib/worker-state-region";
import EntityFormsTab from "@/components/forms/EntityFormsTab";
import { useOrganisationWorkspace } from "@/components/organisation/OrganisationWorkspaceProvider";
import { isWorkerFieldEnabled } from "@/lib/organisation-feature-flags";

type ProfileTab = "basic" | "cards" | "inductions" | "financial" | "forms";

type AccountStatusOption = "active" | "pending_induction" | "Revoked";

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Casual", "Contractor"] as const;

const TAB_ITEMS: Array<{ id: ProfileTab; label: string }> = [
  { id: "basic", label: "Basic Info" },
  { id: "cards", label: "CARDS / VOCs" },
  { id: "inductions", label: "Inductions" },
  { id: "forms", label: "Forms" },
  { id: "financial", label: "Financial Information" },
];

interface WorkerProfileViewProps {
  worker: Worker;
  workers?: Worker[];
  initialVocs?: WorkerVoc[];
  projects: DbProject[];
  initialTab?: ProfileTab;
  lastSignInAt?: string | null;
  canAssignPayRules?: boolean;
  hideFinancialFields?: boolean;
  canManageWorkerRoles?: boolean;
  onBack: () => void;
  onWorkerUpdated: (worker: Worker) => void;
  onWorkerDeleted?: () => void;
}

function WorkerProfileStatusBadge({ worker }: { worker: Worker }) {
  if (isWorkerDeleted(worker)) {
    return (
      <span className="rounded bg-slate-800 px-2.5 py-1 text-xs font-bold text-white">
        Archived
      </span>
    );
  }

  if (isWorkerRevoked(worker)) {
    return (
      <span className="rounded bg-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700">
        Revoked
      </span>
    );
  }

  const status = worker.status ?? "active";
  const styles: Record<string, string> = {
    active: "bg-emerald-100 text-emerald-800",
    pending_induction: "bg-blue-100 text-blue-800",
    expired_ticket: "bg-red-100 text-red-800",
  };
  const completed = worker.onboarding_completed === true;
  const label =
    status === "expired_ticket"
      ? "Non-Compliant"
      : completed || status === "active"
        ? "Active"
        : status === "pending_induction"
          ? "Pending Induction"
          : "Active";
  const badgeClass =
    status === "expired_ticket"
      ? styles.expired_ticket
      : completed || status === "active"
        ? styles.active
        : styles[status] ?? styles.active;

  return (
    <span className={cn("rounded px-2.5 py-1 text-xs font-bold", badgeClass)}>
      {label}
    </span>
  );
}

export default function WorkerProfileView({
  worker,
  workers = [],
  initialVocs = [],
  projects,
  initialTab = "basic",
  lastSignInAt = null,
  canAssignPayRules = false,
  hideFinancialFields = false,
  canManageWorkerRoles = false,
  onBack,
  onWorkerUpdated,
  onWorkerDeleted,
}: WorkerProfileViewProps) {
  const workspace = useOrganisationWorkspace();
  const featureFlags = workspace?.featureFlags;
  const orgId = workspace?.activeCompany?.id ?? null;
  const showEmergencyContact = isWorkerFieldEnabled(featureFlags, "emergency_contact", orgId);
  const showPayRates = isWorkerFieldEnabled(featureFlags, "pay_rates", orgId);
  const showAppPin = isWorkerFieldEnabled(featureFlags, "app_pin", orgId);
  const canViewPayroll = canAssignPayRules && !hideFinancialFields && showPayRates;
  const [currentWorker, setCurrentWorker] = useState(worker);
  const [tab, setTab] = useState<ProfileTab>(initialTab);
  const { toast, showSuccess, showError, dismissToast } = useFormToast();
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [unassigning, setUnassigning] = useState(false);
  const [vocs, setVocs] = useState<WorkerVoc[]>(initialVocs);
  const [loadingVocs, setLoadingVocs] = useState(initialVocs.length === 0);
  const [cardEntries, setCardEntries] = useState<WorkerCardVocEntry[]>(() =>
    hydrateCardsVocsFromWorker(worker, initialVocs).filter(
      (entry) => (entry.category as string) !== "site_induction"
    )
  );

  const visibleTabs = useMemo(
    () =>
      canViewPayroll
        ? TAB_ITEMS
        : TAB_ITEMS.filter((item) => item.id !== "financial"),
    [canViewPayroll]
  );

  useEffect(() => {
    if (!canViewPayroll && tab === "financial") {
      setTab("basic");
    }
  }, [canViewPayroll, tab]);

  useEffect(() => {
    setCurrentWorker(worker);
    setCardEntries(
      hydrateCardsVocsFromWorker(worker, vocs).filter(
        (entry) => (entry.category as string) !== "site_induction"
      )
    );
  }, [worker, vocs]);

  useEffect(() => {
    if (initialVocs.length > 0) {
      setVocs(initialVocs);
      setLoadingVocs(false);
      return;
    }
    let cancelled = false;
    fetchWorkerVocs(worker.id).then((rows) => {
      if (!cancelled) {
        setVocs(rows);
        setLoadingVocs(false);
        setCardEntries(
          hydrateCardsVocsFromWorker(worker, rows).filter(
            (entry) => (entry.category as string) !== "site_induction"
          )
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [worker.id, initialVocs, worker]);

  const patchWorker = (updated: Worker) => {
    setCurrentWorker(updated);
    onWorkerUpdated(updated);
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    const { error, message } = await requestWorkerSoftDelete(currentWorker.id);
    setDeleting(false);
    if (error) {
      showError(error);
      return;
    }
    showSuccess(
      message ?? "Worker deleted. Historical records remain available in Admin Reports."
    );
    setShowDeleteModal(false);
    onWorkerDeleted?.();
  };

  const handleUnassignAll = async () => {
    const confirmed = window.confirm(
      `Unassign ${currentWorker.full_name} from all projects? Historical timesheets stay on the previous projects.`
    );
    if (!confirmed) return;

    setUnassigning(true);
    const { error, message } = await requestWorkerUnassignAll(currentWorker.id);
    setUnassigning(false);

    if (error) {
      showError(error);
      return;
    }

    const updated = applyUnassignedWorkerFields(currentWorker);
    patchWorker(updated);
    showSuccess(message ?? "Worker unassigned from all projects.");
  };

  return (
    <div>
      <button
        type="button"
        onClick={onBack}
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-orange-600"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to worker directory
      </button>

      <div className="mb-6 flex flex-wrap items-start gap-4">
        <div className="relative shrink-0">
          <WorkerProfileAvatar
            photoUrl={currentWorker.photo_url}
            worker={currentWorker}
            displayName={currentWorker.full_name}
            size="lg"
            ringClassName="ring-2 ring-orange-200"
          />
          <button
            type="button"
            onClick={() => setShowPhotoModal(true)}
            className="absolute -bottom-1 -right-1 inline-flex h-8 w-8 items-center justify-center rounded-full border border-orange-200 bg-white text-orange-600 shadow-sm transition hover:border-orange-400 hover:bg-orange-50"
            aria-label="Edit profile photo"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-slate-900">{currentWorker.full_name}</h1>
            {currentWorker.is_apprentice ? (
              <WorkerApprenticeBadge
                className="px-2.5 py-1"
                apprenticeYear={currentWorker.apprentice_year}
              />
            ) : null}
            <WorkerStateRegionBadge state={currentWorker.state} className="px-2.5 py-1" />
            <WorkerProfileStatusBadge worker={currentWorker} />
            {!isWorkerDeleted(currentWorker) && showAppPin ? (
              // LOCKED: Critical worker invite functionality - do not delete or replace
              <ResendInviteButton
                worker={currentWorker}
                lastSignInAt={lastSignInAt}
                label="Resend Invite"
                variant="profile"
                onSuccess={(message, inviteSentAt) => {
                  showSuccess(message);
                  if (inviteSentAt) {
                    patchWorker({ ...currentWorker, invite_sent_at: inviteSentAt });
                  }
                }}
                onError={showError}
              />
            ) : null}
            {!isWorkerDeleted(currentWorker) && !isWorkerRevoked(currentWorker) ? (
              <button
                type="button"
                disabled={unassigning}
                onClick={() => void handleUnassignAll()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-orange-300 hover:text-orange-600 disabled:opacity-50"
              >
                {unassigning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Unlink className="h-3.5 w-3.5" />
                )}
                Unassign
              </button>
            ) : null}
            {!isWorkerDeleted(currentWorker) ? (
              <button
                type="button"
                onClick={() => setShowDeleteModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isWorkerRevoked(currentWorker) ? "Move to Archive" : "Delete Worker"}
              </button>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {currentWorker.trade || "No trade set"}
            {currentWorker.worker_code ? ` · Worker #${currentWorker.worker_code}` : ""}
          </p>
          <div className="mt-2 flex flex-wrap gap-4 text-sm text-slate-600">
            {currentWorker.phone ? (
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-4 w-4 text-slate-400" />
                {currentWorker.phone}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5">
              <Mail className="h-4 w-4 text-slate-400" />
              {currentWorker.email}
            </span>
          </div>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {visibleTabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              "rounded-lg px-4 py-2 text-sm font-medium transition",
              tab === item.id
                ? "bg-orange-500 text-white shadow-sm"
                : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-orange-50 hover:text-orange-600"
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "basic" ? (
        <BasicInfoTab
          worker={currentWorker}
          projects={projects}
          canManageWorkerRoles={canManageWorkerRoles}
          showEmergencyContact={showEmergencyContact}
          onSaved={patchWorker}
        />
      ) : tab === "cards" ? (
        <CardsVocsTab
          worker={currentWorker}
          entries={cardEntries}
          loading={loadingVocs}
          onEntriesChange={setCardEntries}
          onSaved={patchWorker}
          onSuccess={showSuccess}
          onError={showError}
        />
      ) : tab === "inductions" ? (
        <WorkerInductionsTab
          worker={currentWorker}
          workers={workers.length > 0 ? workers : [currentWorker]}
          projects={projects}
        />
      ) : tab === "forms" ? (
        <EntityFormsTab entityType="worker" entityId={currentWorker.id} />
      ) : (
        <FinancialInfoTab
          worker={currentWorker}
          canAssignPayRules={canViewPayroll}
          onSaved={patchWorker}
        />
      )}

      {showPhotoModal && (
        <WorkerPhotoEditModal
          workerId={currentWorker.id}
          currentPhotoUrl={currentWorker.photo_url}
          onClose={() => setShowPhotoModal(false)}
          onPhotoUpdated={(photoUrl) => {
            patchWorker({ ...currentWorker, photo_url: photoUrl });
          }}
        />
      )}

      {showDeleteModal ? (
        <DeleteWorkerConfirmModal
          workerName={currentWorker.full_name}
          saving={deleting}
          archiveFromRevoked={isWorkerRevoked(currentWorker)}
          onClose={() => {
            if (!deleting) setShowDeleteModal(false);
          }}
          onConfirm={() => void handleConfirmDelete()}
        />
      ) : null}

      {toast ? (
        <Toast message={toast.message} variant={toast.variant} onDismiss={dismissToast} />
      ) : null}
    </div>
  );
}

function MaskedTextInput({
  label,
  value,
  onChange,
  masked,
  revealLabel,
  autoComplete = "off",
  inputMode,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  masked: string | null;
  revealLabel: string;
  autoComplete?: string;
  inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
  className?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const showPlain = revealed || !masked;

  return (
    <label className={cn("block space-y-1", className)}>
      <span className={labelClass}>{label}</span>
      <div className="relative">
        <input
          className={cn(inputClass, masked ? "pr-10" : null)}
          value={showPlain ? value : masked}
          onChange={(event) => {
            if (!revealed) setRevealed(true);
            onChange(event.target.value);
          }}
          onFocus={() => {
            if (!revealed) setRevealed(true);
          }}
          readOnly={!showPlain}
          autoComplete={autoComplete}
          inputMode={inputMode}
        />
        {masked ? (
          <button
            type="button"
            onClick={() => setRevealed((open) => !open)}
            className="absolute right-1.5 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-orange-600"
            aria-label={revealed ? `Hide ${revealLabel}` : `Show ${revealLabel}`}
          >
            {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        ) : null}
      </div>
    </label>
  );
}

function BasicInfoTab({
  worker,
  projects,
  canManageWorkerRoles,
  showEmergencyContact = true,
  onSaved,
}: {
  worker: Worker;
  projects: DbProject[];
  canManageWorkerRoles: boolean;
  showEmergencyContact?: boolean;
  onSaved: (worker: Worker) => void;
}) {
  const nameParts = splitWorkerName(worker);
  const [firstName, setFirstName] = useState(nameParts.firstName);
  const [lastName, setLastName] = useState(nameParts.lastName);
  const [email, setEmail] = useState(worker.email);
  const [phone, setPhone] = useState(worker.phone ?? "");
  const [addressLine1, setAddressLine1] = useState(worker.address_line_1 ?? "");
  const [addressLine2, setAddressLine2] = useState(worker.address_line_2 ?? "");
  const [suburb, setSuburb] = useState(worker.suburb ?? "");
  const [postcode, setPostcode] = useState(worker.postcode ?? "");
  const [emergencyContactName, setEmergencyContactName] = useState(
    worker.emergency_contact_name ?? ""
  );
  const [emergencyContactRelationship, setEmergencyContactRelationship] = useState(
    worker.emergency_contact_relationship ?? ""
  );
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(
    worker.emergency_contact_phone ?? ""
  );
  const [trade, setTrade] = useState(worker.trade ?? "");
  const [isApprentice, setIsApprentice] = useState(worker.is_apprentice ?? false);
  const [apprenticeYear, setApprenticeYear] = useState<ApprenticeYear | null>(
    normalizeApprenticeYear(worker.apprentice_year)
  );
  const [hasCompanyVehicle, setHasCompanyVehicle] = useState(
    worker.has_company_vehicle ?? false
  );
  const [assignedVehicleId, setAssignedVehicleId] = useState<string | null>(
    worker.assigned_vehicle_asset_id ?? null
  );
  const [state, setState] = useState<WorkerStateRegion | null>(
    normalizeWorkerStateRegion(worker.state)
  );
  const [workerCode, setWorkerCode] = useState(worker.worker_code ?? "");
  const [employmentType, setEmploymentType] = useState(worker.employment_type ?? "");
  const [accountStatus, setAccountStatus] = useState<AccountStatusOption>(() =>
    isWorkerRevoked(worker) ? "Revoked" : (worker.status as AccountStatusOption) ?? "active"
  );
  const [projectIds, setProjectIds] = useState<string[]>(() =>
    getWorkerAssignedProjectIds(worker)
  );
  const [securityRole, setSecurityRole] = useState<SecurityRole>(
    normalizeSecurityRole(worker.security_role)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const parts = splitWorkerName(worker);
    setFirstName(parts.firstName);
    setLastName(parts.lastName);
    setEmail(worker.email);
    setPhone(worker.phone ?? "");
    setAddressLine1(worker.address_line_1 ?? "");
    setAddressLine2(worker.address_line_2 ?? "");
    setSuburb(worker.suburb ?? "");
    setPostcode(worker.postcode ?? "");
    setEmergencyContactName(worker.emergency_contact_name ?? "");
    setEmergencyContactRelationship(worker.emergency_contact_relationship ?? "");
    setEmergencyContactPhone(worker.emergency_contact_phone ?? "");
    setTrade(worker.trade ?? "");
    setIsApprentice(worker.is_apprentice ?? false);
    setApprenticeYear(normalizeApprenticeYear(worker.apprentice_year));
    setHasCompanyVehicle(worker.has_company_vehicle ?? false);
    setAssignedVehicleId(worker.assigned_vehicle_asset_id ?? null);
    setState(normalizeWorkerStateRegion(worker.state));
    setWorkerCode(worker.worker_code ?? "");
    setEmploymentType(worker.employment_type ?? "");
    setAccountStatus(
      isWorkerRevoked(worker) ? "Revoked" : (worker.status as AccountStatusOption) ?? "active"
    );
    setProjectIds(getWorkerAssignedProjectIds(worker));
    setSecurityRole(normalizeSecurityRole(worker.security_role));
  }, [worker]);

  const fullName = useMemo(
    () => buildWorkerFullName(firstName, lastName),
    [firstName, lastName]
  );

  const handleSave = async () => {
    if (isWorkerDeleted(worker)) {
      setError("Deleted workers cannot be edited. Use Admin Reports to extract archived data.");
      return;
    }
    if (!firstName.trim() || !lastName.trim() || !email.trim()) {
      setError("First name, last name, and email are required.");
      return;
    }
    if (hasCompanyVehicle && !assignedVehicleId) {
      setError("Please select a company vehicle.");
      return;
    }
    const apprenticeYearError = apprenticeYearRequiredMessage(
      isApprentice,
      apprenticeYear
    );
    if (apprenticeYearError) {
      setError(apprenticeYearError);
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const wasRevoked = isWorkerRevoked(worker);
      const wantsRevoked = accountStatus === "Revoked";
      const apprenticeFields = resolveApprenticeWriteFields(
        isApprentice,
        apprenticeYear
      );

      if (wantsRevoked !== wasRevoked) {
        const { error: revokeError } = await requestWorkerRevokeAccess(
          worker.id,
          wantsRevoked
        );
        if (revokeError) {
          setError(revokeError);
          return;
        }
      }

      const nextStatus =
        accountStatus === "Revoked"
          ? "Revoked"
          : accountStatus === "pending_induction"
            ? "pending_induction"
            : "active";

      const { error: updateError } = await updateWorker(worker.id, {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        full_name: fullName,
        email: email.trim(),
        phone: phone.trim() || null,
        address_line_1: addressLine1.trim() || null,
        address_line_2: addressLine2.trim() || null,
        suburb: suburb.trim() || null,
        postcode: postcode.trim() || null,
        emergency_contact_name: emergencyContactName.trim() || null,
        emergency_contact_relationship: emergencyContactRelationship.trim() || null,
        emergency_contact_phone: emergencyContactPhone.trim() || null,
        trade: trade.trim() || null,
        ...apprenticeFields,
        has_company_vehicle: hasCompanyVehicle,
        assigned_vehicle_asset_id: hasCompanyVehicle ? assignedVehicleId : null,
        state,
        worker_code: workerCode.trim() || null,
        employment_type: employmentType.trim() || null,
        status: nextStatus,
      });

      if (updateError) {
        setError(updateError);
        return;
      }

      if (
        canManageWorkerRoles &&
        securityRole !== normalizeSecurityRole(worker.security_role)
      ) {
        const { error: roleError } = await updateWorkerSecurityRole(worker.id, securityRole);
        if (roleError) {
          setError(roleError);
          return;
        }
      }

      let resolvedPayRuleId =
        worker.pay_rule_id ?? worker.pay_rule_template_id ?? null;

      if (state) {
        const { templateId } = await assignDefaultPayRuleToWorker(
          worker.id,
          state,
          isApprentice
        );
        resolvedPayRuleId = templateId ?? resolvedPayRuleId;
      }

      const { error: assignError } = await setWorkerProjectAssignments(
        { ...worker, full_name: fullName },
        projectIds
      );

      if (assignError) {
        setError(assignError);
        return;
      }

      onSaved({
        ...worker,
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        full_name: fullName,
        email: email.trim(),
        phone: phone.trim() || null,
        address_line_1: addressLine1.trim() || null,
        address_line_2: addressLine2.trim() || null,
        suburb: suburb.trim() || null,
        postcode: postcode.trim() || null,
        emergency_contact_name: emergencyContactName.trim() || null,
        emergency_contact_relationship: emergencyContactRelationship.trim() || null,
        emergency_contact_phone: emergencyContactPhone.trim() || null,
        trade: trade.trim() || null,
        ...apprenticeFields,
        has_company_vehicle: hasCompanyVehicle,
        assigned_vehicle_asset_id: hasCompanyVehicle ? assignedVehicleId : null,
        state,
        worker_code: workerCode.trim() || null,
        employment_type: employmentType.trim() || null,
        status: nextStatus,
        is_revoked: wantsRevoked,
        is_archived: wantsRevoked,
        assigned_project_ids: wantsRevoked ? [] : projectIds,
        assigned_project_id: wantsRevoked ? null : projectIds[0] ?? null,
        pay_rule_id: resolvedPayRuleId,
        pay_rule_template_id: resolvedPayRuleId,
        security_role: canManageWorkerRoles ? securityRole : worker.security_role,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to save changes");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={cn(sectionClass, "space-y-4")}>
      <p className="text-sm text-slate-500">
        Update contact details, employment information, project assignment, and account status.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className={labelClass}>First name *</span>
          <input className={inputClass} value={firstName} onChange={(e) => setFirstName(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className={labelClass}>Last name *</span>
          <input className={inputClass} value={lastName} onChange={(e) => setLastName(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className={labelClass}>Email</span>
          <input
            type="email"
            className={inputClass}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className={labelClass}>Phone</span>
          <input className={inputClass} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="block space-y-1 sm:col-span-2">
          <span className={labelClass}>Address Line 1</span>
          <input
            className={inputClass}
            value={addressLine1}
            onChange={(e) => setAddressLine1(e.target.value)}
            autoComplete="address-line1"
          />
        </label>
        <label className="block space-y-1 sm:col-span-2">
          <span className={labelClass}>Address Line 2 (Optional)</span>
          <input
            className={inputClass}
            value={addressLine2}
            onChange={(e) => setAddressLine2(e.target.value)}
            autoComplete="address-line2"
          />
        </label>
        <label className="block space-y-1">
          <span className={labelClass}>Suburb / City</span>
          <input
            className={inputClass}
            value={suburb}
            onChange={(e) => setSuburb(e.target.value)}
            autoComplete="address-level2"
          />
        </label>
        <label className="block space-y-1">
          <span className={labelClass}>Postal / Zip Code</span>
          <input
            className={inputClass}
            value={postcode}
            onChange={(e) => setPostcode(e.target.value)}
            autoComplete="postal-code"
          />
        </label>
        {showEmergencyContact ? (
          <>
            <p className="sm:col-span-2 text-sm font-semibold text-slate-900">Emergency Contact</p>
            <label className="block space-y-1 sm:col-span-2">
              <span className={labelClass}>Contact Name</span>
              <input
                className={inputClass}
                value={emergencyContactName}
                onChange={(e) => setEmergencyContactName(e.target.value)}
                autoComplete="name"
              />
            </label>
            <label className="block space-y-1">
              <span className={labelClass}>Relationship</span>
              <input
                className={inputClass}
                value={emergencyContactRelationship}
                onChange={(e) => setEmergencyContactRelationship(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className={labelClass}>Contact Phone Number</span>
              <input
                className={inputClass}
                value={emergencyContactPhone}
                onChange={(e) => setEmergencyContactPhone(e.target.value)}
                inputMode="tel"
                autoComplete="tel"
              />
            </label>
          </>
        ) : null}
        <label className="block space-y-1">
          <span className={labelClass}>Role / trade</span>
          <input className={inputClass} value={trade} onChange={(e) => setTrade(e.target.value)} />
        </label>
        <div className="sm:col-span-2">
          <StateRegionSelector
            id={`worker-profile-state-${worker.id}`}
            value={state}
            onChange={setState}
            disabled={saving}
          />
        </div>
        <WorkerApprenticeFields
          idPrefix={`worker-profile-apprentice-${worker.id}`}
          className="sm:col-span-2"
          isApprentice={isApprentice}
          apprenticeYear={apprenticeYear}
          onIsApprenticeChange={setIsApprentice}
          onApprenticeYearChange={setApprenticeYear}
          disabled={saving}
        />
        <WorkerCompanyVehicleFields
          idPrefix="profile-company-vehicle"
          hasCompanyVehicle={hasCompanyVehicle}
          assignedVehicleId={assignedVehicleId}
          onHasCompanyVehicleChange={setHasCompanyVehicle}
          onAssignedVehicleChange={setAssignedVehicleId}
          disabled={saving}
        />
        <label className="block space-y-1">
          <span className={labelClass}>Worker code / number</span>
          <input
            className={inputClass}
            value={workerCode}
            onChange={(e) => setWorkerCode(e.target.value)}
            placeholder="e.g. W-1042"
          />
        </label>
        <label className="block space-y-1">
          <span className={labelClass}>Employment type</span>
          <select
            className={inputClass}
            value={employmentType}
            onChange={(e) => setEmploymentType(e.target.value)}
          >
            <option value="">Select type</option>
            {EMPLOYMENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className={labelClass}>Account status</span>
          {isWorkerDeleted(worker) ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              Deleted — archived for administrative reporting
            </p>
          ) : (
            <select
              className={inputClass}
              value={accountStatus}
              onChange={(e) => setAccountStatus(e.target.value as AccountStatusOption)}
            >
              <option value="active">Active</option>
              <option value="pending_induction">Pending Induction</option>
              <option value="Revoked">Revoked</option>
            </select>
          )}
        </label>
        {canManageWorkerRoles ? (
          <WorkerSecurityRoleSelect
            id={`profile-security-role-${worker.id}`}
            value={securityRole}
            onChange={setSecurityRole}
            disabled={saving || isWorkerDeleted(worker)}
          />
        ) : null}
      </div>

      <div className="space-y-2">
        <span className={labelClass}>Assigned projects</span>
        <WorkerAssignedProjectsPicker
          projects={projects}
          selectedIds={projectIds}
          onChange={setProjectIds}
          disabled={accountStatus === "Revoked" || isWorkerDeleted(worker)}
          saving={saving}
        />
      </div>

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}

      <button
        type="button"
        disabled={saving || isWorkerDeleted(worker)}
        onClick={() => void handleSave()}
        className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-500 disabled:opacity-50"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save basic info
      </button>
    </div>
  );
}

function pendingVocHasContent(entry: WorkerCardVocEntry | null): boolean {
  if (!entry) return false;
  return Boolean(
    entry.voc_type?.trim() ||
      entry.ticket_name?.trim() ||
      entry.ticket_number?.trim() ||
      entry.issue_date ||
      entry.expiry_date ||
      entry.document_url ||
      entry.document_url_back ||
      (entry.secondary_vocs?.length ?? 0) > 0
  );
}

function CardsVocsTab({
  worker,
  entries,
  loading,
  onEntriesChange,
  onSaved,
  onSuccess,
  onError,
}: {
  worker: Worker;
  entries: WorkerCardVocEntry[];
  loading: boolean;
  onEntriesChange: (entries: WorkerCardVocEntry[]) => void;
  onSaved: (worker: Worker) => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}) {
  const router = useRouter();
  const editorRef = useRef<WorkerCardsVocsEditorHandle>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = {
    success: onSuccess,
    error: onError,
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);

    try {
      const workerId = worker.id?.trim();
      if (!workerId) {
        throw new Error("Worker is required.");
      }

      let nextEntries = entries;
      const pending = editorRef.current?.readPendingDraft() ?? null;
      if (pendingVocHasContent(pending) && pending) {
        const parsed = workerVocFormSchema.safeParse({
          worker_id: workerId,
          voc_type: getVocStoredType({
            voc_type: pending.voc_type,
            title: pending.ticket_name,
          }),
          ticket_number: pending.ticket_number,
          issue_date: pending.issue_date,
          expiry_date: pending.expiry_date,
          document_url: pending.document_url,
          document_url_back: pending.document_url_back,
          secondary_vocs: pending.secondary_vocs ?? undefined,
        });
        if (!parsed.success) {
          throw new Error(firstWorkerValidationMessage(parsed.error));
        }
        if (!isVocTypeComplete(parsed.data.voc_type)) {
          throw new Error(VOC_OTHER_UNSPECIFIED_ERROR);
        }

        const savedDraft: WorkerCardVocEntry = {
          ...pending,
          voc_type: parsed.data.voc_type,
          ticket_name: parsed.data.voc_type,
          secondary_vocs: parsed.data.secondary_vocs,
        };
        nextEntries = nextEntries.some((entry) => entry.id === savedDraft.id)
          ? nextEntries.map((entry) =>
              entry.id === savedDraft.id ? savedDraft : entry
            )
          : [...nextEntries, savedDraft];
      }

      const incompletePlantVoc = nextEntries.find((entry) => {
        if (entry.category !== "plant_voc") return false;
        return !isVocTypeComplete(
          getVocStoredType({
            voc_type: entry.voc_type,
            title: entry.ticket_name,
          })
        );
      });
      if (incompletePlantVoc) {
        const stored = getVocStoredType({
          voc_type: incompletePlantVoc.voc_type,
          title: incompletePlantVoc.ticket_name,
        });
        throw new Error(
          stored
            ? VOC_OTHER_UNSPECIFIED_ERROR
            : "Please select a VOC type for each Plant Operations VOC entry."
        );
      }

      const serialized = serializeCardsVocs(nextEntries);
      const { error: updateError } = await updateWorker(workerId, {
        cards_vocs: serialized,
      });
      if (updateError) {
        throw new Error(updateError);
      }

      const existingVocs = await fetchWorkerVocs(workerId);
      const vocRowsToInsert: {
        title: string;
        voc_type: string;
        issue_date: string | null;
        expiry_date: string | null;
        document_url: string | null;
        secondary_vocs: string[];
      }[] = [];
      for (const entry of serialized) {
        if (entry.category !== "plant_voc") continue;
        const vocType = getVocStoredType({
          voc_type: entry.voc_type,
          title: entry.ticket_name,
        });
        if (!isVocTypeComplete(vocType)) continue;
        const parsedVoc = workerVocFormSchema.safeParse({
          worker_id: workerId,
          voc_type: vocType,
          ticket_number: entry.ticket_number,
          issue_date: entry.issue_date,
          expiry_date: entry.expiry_date,
          document_url: entry.document_url,
          document_url_back: entry.document_url_back,
          secondary_vocs: [],
        });
        if (!parsedVoc.success) {
          throw new Error(firstWorkerValidationMessage(parsedVoc.error));
        }
        const vocPayload = parsedVoc.data;
        const payload = {
          title: vocPayload.voc_type,
          voc_type: vocPayload.voc_type,
          issue_date: vocPayload.issue_date ?? null,
          expiry_date: vocPayload.expiry_date ?? null,
          document_url: vocPayload.document_url ?? null,
          secondary_vocs: [] as string[],
        };
        const matched =
          existingVocs.find((row) => row.id === entry.id) ??
          existingVocs.find(
            (row) =>
              getVocStoredType(row) === vocType &&
              (row.document_url ?? null) === (entry.document_url ?? null)
          );
        if (matched) {
          const { error: vocError } = await updateWorkerVoc(matched.id, payload);
          if (vocError) {
            throw new Error(vocError);
          }
          continue;
        }
        vocRowsToInsert.push(payload);
      }
      if (vocRowsToInsert.length > 0) {
        const { error: vocError } = await insertWorkerVocs(workerId, vocRowsToInsert);
        if (vocError) {
          throw new Error(vocError);
        }
      }

      const { error: statusError } = await updateWorkerStatusFromVocs(
        workerId,
        worker.drivers_licence_expiry,
        serialized
          .filter((entry) => entry.category !== "white_card")
          .map((entry) => entry.expiry_date)
      );
      if (statusError) {
        throw new Error(statusError);
      }

      onEntriesChange(serialized);
      editorRef.current?.resetPendingDraft();
      onSaved({
        ...worker,
        cards_vocs: serialized,
      });
      toast.success("VOC saved.");
      router.refresh();
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Failed to save changes";
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
        Loading tickets and VOCs…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        Manage cards and qualifications. Add every card through the VOC form.
      </p>

      <WorkerCardsVocsEditor
        ref={editorRef}
        workerId={worker.id}
        entries={entries}
        onChange={onEntriesChange}
      />

      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}

      <button
        type="button"
        disabled={saving}
        onClick={() => void handleSave()}
        className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-500 disabled:opacity-50"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save CARDS / VOCs
      </button>
    </div>
  );
}

function FinancialInfoTab({
  worker,
  canAssignPayRules,
  onSaved,
}: {
  worker: Worker;
  canAssignPayRules: boolean;
  onSaved: (worker: Worker) => void;
}) {
  const assignedRuleName = resolvePayRuleTemplateNameForWorker(worker.state);
  const travelCategory =
    worker.state === "NSW"
      ? resolveTravelPayrollCategory(worker.is_apprentice ?? false, worker.state)
      : null;
  const [tfn, setTfn] = useState(worker.tfn ?? "");
  const [bankName, setBankName] = useState(worker.bank_name ?? "");
  const [bankBsb, setBankBsb] = useState(worker.bank_bsb ?? "");
  const [bankAccountNumber, setBankAccountNumber] = useState(
    worker.bank_account_number ?? ""
  );
  const [superFund, setSuperFund] = useState(worker.super_fund ?? "");
  const [superUsi, setSuperUsi] = useState(worker.super_usi ?? "");
  const [superMemberNumber, setSuperMemberNumber] = useState(
    worker.super_member_number ?? ""
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTfn(worker.tfn ?? "");
    setBankName(worker.bank_name ?? "");
    setBankBsb(worker.bank_bsb ?? "");
    setBankAccountNumber(worker.bank_account_number ?? "");
    setSuperFund(worker.super_fund ?? "");
    setSuperUsi(worker.super_usi ?? "");
    setSuperMemberNumber(worker.super_member_number ?? "");
  }, [worker]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    const formattedBsb = formatWorkerBsb(bankBsb);
    const { error: updateError } = await updateWorker(worker.id, {
      tfn: tfn.trim() || null,
      bank_name: bankName.trim() || null,
      bank_bsb: formattedBsb,
      bank_account_number: bankAccountNumber.trim() || null,
      super_fund: superFund.trim() || null,
      super_usi: superUsi.trim() || null,
      super_member_number: superMemberNumber.trim() || null,
    });
    setSaving(false);
    if (updateError) {
      setError(updateError);
      return;
    }
    onSaved({
      ...worker,
      tfn: tfn.trim() || null,
      bank_name: bankName.trim() || null,
      bank_bsb: formattedBsb,
      bank_account_number: bankAccountNumber.trim() || null,
      super_fund: superFund.trim() || null,
      super_usi: superUsi.trim() || null,
      super_member_number: superMemberNumber.trim() || null,
    });
  };

  return (
    <div className="space-y-4">
      {canAssignPayRules ? (
        <div className={cn(sectionClass, "space-y-3")}>
          <p className="text-sm font-semibold text-slate-900">Payroll rule assignment</p>
          <p className="text-xs text-slate-500">
            Pay rules are assigned automatically from the worker&apos;s state/region and apprentice
            status on the Basic Info tab.
          </p>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-slate-500">Assigned pay rule</dt>
              <dd className="mt-1">
                <select
                  className={inputClass}
                  value={assignedRuleName ?? ""}
                  disabled
                  aria-label="Assigned pay rule"
                >
                  <option value="">
                    {assignedRuleName ?? "Not assigned — set state/region on Basic Info"}
                  </option>
                  {assignedRuleName ? (
                    <option value={assignedRuleName}>{assignedRuleName}</option>
                  ) : null}
                </select>
              </dd>
            </div>
            {travelCategory ? (
              <div>
                <dt className="text-slate-500">NSW travel export category</dt>
                <dd className="font-semibold text-slate-900">{travelCategory}</dd>
              </div>
            ) : null}
          </dl>
        </div>
      ) : null}

      <div className={cn(sectionClass, "space-y-4")}>
        <p className="text-sm font-semibold text-slate-900">Financial & Payroll Details</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1 sm:col-span-2">
            <span className={labelClass}>Bank Account Name</span>
            <input
              className={inputClass}
              value={bankName}
              onChange={(event) => setBankName(event.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="block space-y-1">
            <span className={labelClass}>BSB</span>
            <input
              className={inputClass}
              value={bankBsb}
              onChange={(event) => setBankBsb(event.target.value)}
              onBlur={() => {
                const formatted = formatWorkerBsb(bankBsb);
                if (formatted) setBankBsb(formatted);
              }}
              inputMode="numeric"
              placeholder="000-000"
              autoComplete="off"
            />
          </label>
          <MaskedTextInput
            label="Account Number"
            value={bankAccountNumber}
            onChange={setBankAccountNumber}
            masked={maskWorkerAccountNumber(bankAccountNumber)}
            revealLabel="account number"
            inputMode="numeric"
          />
          <MaskedTextInput
            label="Tax File Number (TFN)"
            value={tfn}
            onChange={setTfn}
            masked={maskWorkerTaxFileNumber(tfn)}
            revealLabel="tax file number"
            className="sm:col-span-2"
          />
          <label className="block space-y-1">
            <span className={labelClass}>Superannuation Fund</span>
            <input
              className={inputClass}
              value={superFund}
              onChange={(event) => setSuperFund(event.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className={labelClass}>USI</span>
            <input
              className={inputClass}
              value={superUsi}
              onChange={(event) => setSuperUsi(event.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="block space-y-1 sm:col-span-2">
            <span className={labelClass}>Super Member Number</span>
            <input
              className={inputClass}
              value={superMemberNumber}
              onChange={(event) => setSuperMemberNumber(event.target.value)}
              autoComplete="off"
            />
          </label>
        </div>
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <button
        type="button"
        disabled={saving}
        onClick={() => void handleSave()}
        className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-500 disabled:opacity-50"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save financial details
      </button>
    </div>
  );
}
