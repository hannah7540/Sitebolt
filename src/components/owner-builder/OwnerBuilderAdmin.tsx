"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  Download,
  Eye,
  Loader2,
  LogOut,
  Phone,
  Printer,
  RefreshCw,
  Settings,
  Shield,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  obAdminSignOutAction,
  obChangePasswordAction,
  obCreateOwnerAccountAction,
  obDeleteSignInAction,
  obGetSessionAction,
  obGetSiteSettingsAction,
  obListOnSiteAction,
  obListRegisterAction,
  obListSitesAction,
  obLogoutAction,
  obResetSelectedOwnerPasswordAction,
  obSaveSiteSettingsAction,
  obSelectSiteAction,
} from "@/app/actions/owner-builder";
import { formatObNswDateTime } from "@/lib/owner-builder/time";
import type {
  ObSignIn,
  ObSiteOption,
  ObSiteSettings,
  ObUser,
  ObVisitorType,
} from "@/lib/owner-builder/types";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";
import { cardClass, inputClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

type AdminTab = "muster" | "register" | "qr" | "settings" | "password" | "builders";

function formatAu(iso: string | null | undefined) {
  return formatObNswDateTime(iso);
}

function toDateInputValue(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function gateUrl(origin: string, siteSlug: string) {
  return `${origin.replace(/\/$/, "")}/owner-builder/gate/${encodeURIComponent(siteSlug)}`;
}

function downloadCsv(rows: ObSignIn[], filename: string) {
  const headers = [
    "signed_in_at_nsw",
    "signed_out_at_nsw",
    "auto_signed_out",
    "visitor_type",
    "full_name",
    "company_name",
    "mobile_number",
    "purpose",
    "trade_role",
    "white_card_number",
    "has_white_card_photo",
    "high_risk_licence",
    "has_high_risk_licence_photo",
    "emergency_contact_name",
    "emergency_contact_phone",
    "swms_acknowledged",
    "has_swms_document",
    "induction_acknowledged",
    "has_sign_in_signature",
    "has_sign_out_signature",
  ];

  const escape = (value: unknown) => {
    const raw = value == null ? "" : String(value);
    if (/[",\n]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`;
    return raw;
  };

  const lines = [
    headers.join(","),
    ...rows.map((row) =>
      [
        formatObNswDateTime(row.signed_in_at),
        row.signed_out_at ? formatObNswDateTime(row.signed_out_at) : "",
        row.auto_signed_out,
        row.visitor_type,
        row.full_name,
        row.company_name,
        row.mobile_number,
        row.purpose,
        row.trade_role,
        row.white_card_number,
        Boolean(row.white_card_photo_url),
        row.high_risk_licence,
        Boolean(row.high_risk_licence_photo_url),
        row.emergency_contact_name,
        row.emergency_contact_phone,
        row.swms_acknowledged,
        Boolean(row.swms_document_url),
        row.induction_acknowledged,
        Boolean(row.sign_in_signature),
        Boolean(row.sign_out_signature),
      ]
        .map(escape)
        .join(",")
    ),
  ];

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function OwnerBuilderAdmin() {
  const router = useRouter();
  const [user, setUser] = useState<ObUser | null>(null);
  const [tab, setTab] = useState<AdminTab>("muster");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [onSite, setOnSite] = useState<ObSignIn[]>([]);
  const [register, setRegister] = useState<ObSignIn[]>([]);
  const [settings, setSettings] = useState<ObSiteSettings | null>(null);

  const today = useMemo(() => toDateInputValue(new Date()), []);
  const weekAgo = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return toDateInputValue(d);
  }, []);

  const [fromDate, setFromDate] = useState(weekAgo);
  const [toDate, setToDate] = useState(today);
  const [query, setQuery] = useState("");
  const [visitorType, setVisitorType] = useState<ObVisitorType | "all">("all");

  const [siteName, setSiteName] = useState("");
  const [siteAddress, setSiteAddress] = useState("");
  const [principal, setPrincipal] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [assemblyPoint, setAssemblyPoint] = useState("");
  const [siteRules, setSiteRules] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetOwnerPassword, setResetOwnerPassword] = useState("");
  const [activeSiteSlug, setActiveSiteSlug] = useState(OB_DEFAULT_SITE_SLUG);
  const [sites, setSites] = useState<ObSiteOption[]>([]);
  const [newUsername, setNewUsername] = useState("");
  const [newTempPassword, setNewTempPassword] = useState("");
  const [newSiteName, setNewSiteName] = useState("");
  const [newSiteAddress, setNewSiteAddress] = useState("");
  const [createdAccount, setCreatedAccount] = useState<{
    username: string;
    siteSlug: string;
    gatePath: string;
    temporaryPassword: string;
  } | null>(null);

  const [origin, setOrigin] = useState("");
  const [evidenceRow, setEvidenceRow] = useState<ObSignIn | null>(null);
  const [docUrls, setDocUrls] = useState<{
    white_card: string | null;
    high_risk: string | null;
    swms: string | null;
  }>({ white_card: null, high_risk: null, swms: null });
  const [docMeta, setDocMeta] = useState<{
    white_card: boolean;
    high_risk: boolean;
    swms: boolean;
  }>({ white_card: false, high_risk: false, swms: false });
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);

  const siteSlug = activeSiteSlug || settings?.site_slug || OB_DEFAULT_SITE_SLUG;
  const qrHref = origin ? gateUrl(origin, siteSlug) : `/owner-builder/gate/${siteSlug}`;
  const selectedSite = sites.find((site) => site.site_slug === siteSlug) ?? null;

  const applySettingsForm = useCallback((next: ObSiteSettings | null) => {
    setSettings(next);
    setSiteName(next?.site_name ?? "");
    setSiteAddress(next?.site_address ?? "");
    setPrincipal(next?.principal_contractor_name ?? "");
    setEmergencyPhone(next?.emergency_contact_phone ?? "");
    setAssemblyPoint(next?.assembly_point ?? "");
    setSiteRules(next?.site_rules_text ?? "");
  }, []);

  const loadSiteData = useCallback(
    async (slug: string) => {
      const [settingsResult, musterResult] = await Promise.all([
        obGetSiteSettingsAction(slug),
        obListOnSiteAction(slug),
      ]);
      if (settingsResult.error) setError(settingsResult.error);
      if (settingsResult.siteSlug) setActiveSiteSlug(settingsResult.siteSlug);
      applySettingsForm(settingsResult.settings);
      if (musterResult.error) setError(musterResult.error);
      setOnSite(musterResult.rows);
    },
    [applySettingsForm]
  );

  const bootstrap = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const session = await obGetSessionAction();
      if (!session.user) {
        router.replace("/owner-builder/login");
        return;
      }
      setUser(session.user);
      const initialSlug =
        session.siteSlug ||
        session.user.site_slug ||
        OB_DEFAULT_SITE_SLUG;
      setActiveSiteSlug(initialSlug);

      if (session.user.role === "master") {
        const sitesResult = await obListSitesAction();
        if (sitesResult.error) setError(sitesResult.error);
        setSites(sitesResult.sites);
      } else {
        setSites([]);
      }

      await loadSiteData(initialSlug);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load admin.");
    } finally {
      setLoading(false);
    }
  }, [loadSiteData, router]);

  useEffect(() => {
    setOrigin(window.location.origin);
    void bootstrap();
  }, [bootstrap]);

  const refreshMuster = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await obListOnSiteAction(siteSlug);
      if (result.error) setError(result.error);
      if (result.siteSlug) setActiveSiteSlug(result.siteSlug);
      setOnSite(result.rows);
    } finally {
      setBusy(false);
    }
  };

  const loadRegister = async () => {
    setBusy(true);
    setError(null);
    try {
      const fromIso = fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : null;
      const toIso = toDate ? new Date(`${toDate}T23:59:59.999`).toISOString() : null;
      const result = await obListRegisterAction({
        siteSlug,
        fromIso,
        toIso,
        query,
        visitorType,
      });
      if (result.error) setError(result.error);
      if (result.siteSlug) setActiveSiteSlug(result.siteSlug);
      setRegister(result.rows);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (tab === "register" && user) {
      void loadRegister();
    }
    // intentionally re-run when filters/tab/site change after auth
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, user, siteSlug]);

  const onSwitchSite = async (nextSlug: string) => {
    if (!nextSlug || nextSlug === siteSlug) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await obSelectSiteAction(nextSlug);
      if (result.error || !result.siteSlug) {
        setError(result.error || "Failed to switch site.");
        return;
      }
      setActiveSiteSlug(result.siteSlug);
      await loadSiteData(result.siteSlug);
      setMessage(`Switched to ${result.siteSlug}.`);
      if (tab === "register") {
        // loadRegister uses siteSlug state; force after set
      }
    } finally {
      setBusy(false);
    }
  };

  const onAdminSignOut = async (id: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await obAdminSignOutAction(id, siteSlug);
      if (result.error) {
        setError(result.error);
        return;
      }
      setMessage("Visitor signed out.");
      await refreshMuster();
      if (tab === "register") await loadRegister();
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (id: string) => {
    if (!window.confirm("Delete this sign-in record permanently?")) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await obDeleteSignInAction(id, siteSlug);
      if (result.error) {
        setError(result.error);
        return;
      }
      setMessage("Record deleted.");
      await refreshMuster();
      await loadRegister();
    } finally {
      setBusy(false);
    }
  };

  const onSaveSettings = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await obSaveSiteSettingsAction({
        site_slug: siteSlug,
        site_name: siteName,
        site_address: siteAddress,
        principal_contractor_name: principal,
        emergency_contact_phone: emergencyPhone,
        assembly_point: assemblyPoint,
        site_rules_text: siteRules,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      applySettingsForm(result.settings);
      setMessage("Site settings saved.");
    } finally {
      setBusy(false);
    }
  };

  const onChangeOwnPassword = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (newPassword !== confirmPassword) {
        setError("New passwords do not match.");
        return;
      }
      const result = await obChangePasswordAction({
        currentPassword,
        newPassword,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage("Password updated.");
    } finally {
      setBusy(false);
    }
  };

  const onResetSelectedOwner = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await obResetSelectedOwnerPasswordAction({
        newPassword: resetOwnerPassword,
        siteSlug,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setResetOwnerPassword("");
      setMessage(
        result.username
          ? `${result.username}'s password has been reset.`
          : "Owner password has been reset."
      );
    } finally {
      setBusy(false);
    }
  };

  const onCreateOwner = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    setCreatedAccount(null);
    try {
      const result = await obCreateOwnerAccountAction({
        username: newUsername,
        temporaryPassword: newTempPassword,
        siteName: newSiteName,
        siteAddress: newSiteAddress,
      });
      if (result.error || !result.siteSlug || !result.gatePath) {
        setError(result.error || "Failed to create owner-builder account.");
        return;
      }
      setCreatedAccount({
        username: result.user?.username || newUsername.trim(),
        siteSlug: result.siteSlug,
        gatePath: result.gatePath,
        temporaryPassword: newTempPassword,
      });
      setNewUsername("");
      setNewTempPassword("");
      setNewSiteName("");
      setNewSiteAddress("");
      const sitesResult = await obListSitesAction();
      if (!sitesResult.error) setSites(sitesResult.sites);
      setMessage(`Created owner-builder ${result.user?.username || newUsername}.`);
    } finally {
      setBusy(false);
    }
  };

  const onLogout = async () => {
    await obLogoutAction();
    router.replace("/owner-builder/login");
    router.refresh();
  };

  const loadDocUrl = async (
    signInId: string,
    kind: "white_card" | "high_risk" | "swms"
  ): Promise<{ url: string | null; isPdf: boolean; error: string | null }> => {
    const params = new URLSearchParams({
      signInId,
      kind,
      siteSlug,
    });
    const response = await fetch(`/api/owner-builder/white-card?${params}`, {
      credentials: "same-origin",
    });
    const data = (await response.json()) as {
      url?: string;
      isPdf?: boolean;
      error?: string;
    };
    if (!response.ok || !data.url) {
      return { url: null, isPdf: false, error: data.error || "Failed to load document." };
    }
    return { url: data.url, isPdf: Boolean(data.isPdf), error: null };
  };

  const openEvidence = async (row: ObSignIn) => {
    setEvidenceRow(row);
    setDocUrls({ white_card: null, high_risk: null, swms: null });
    setDocMeta({ white_card: false, high_risk: false, swms: false });
    setDocsError(null);
    setDocsLoading(true);
    try {
      const kinds = [
        row.white_card_photo_url ? ("white_card" as const) : null,
        row.high_risk_licence_photo_url ? ("high_risk" as const) : null,
        row.swms_document_url ? ("swms" as const) : null,
      ].filter(Boolean) as Array<"white_card" | "high_risk" | "swms">;

      const results = await Promise.all(
        kinds.map(async (kind) => ({ kind, ...(await loadDocUrl(row.id, kind)) }))
      );

      const nextUrls = { white_card: null, high_risk: null, swms: null } as {
        white_card: string | null;
        high_risk: string | null;
        swms: string | null;
      };
      const nextMeta = { white_card: false, high_risk: false, swms: false };
      const errors: string[] = [];
      for (const result of results) {
        if (result.error) errors.push(`${result.kind}: ${result.error}`);
        nextUrls[result.kind] = result.url;
        nextMeta[result.kind] = result.isPdf;
      }
      setDocUrls(nextUrls);
      setDocMeta(nextMeta);
      if (errors.length) setDocsError(errors.join(" · "));
    } catch (cause) {
      setDocsError(cause instanceof Error ? cause.message : "Failed to load documents.");
    } finally {
      setDocsLoading(false);
    }
  };

  const downloadDocumentsZip = async () => {
    setZipBusy(true);
    setError(null);
    setMessage(null);
    try {
      const fromIso = fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : "";
      const toIso = toDate ? new Date(`${toDate}T23:59:59.999`).toISOString() : "";
      const params = new URLSearchParams({
        siteSlug,
        visitorType,
      });
      if (fromIso) params.set("fromIso", fromIso);
      if (toIso) params.set("toIso", toIso);
      if (query.trim()) params.set("query", query.trim());

      const response = await fetch(`/api/owner-builder/export-documents?${params}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error || "ZIP export failed.");
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `owner-builder-documents-${toDate || today}.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
      setMessage("Documents ZIP downloaded.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ZIP export failed.");
    } finally {
      setZipBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-orange-500" />
        Loading admin…
      </div>
    );
  }

  if (!user) return null;

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof Users }> = [
    { id: "muster", label: "On-site", icon: Users },
    { id: "register", label: "Register", icon: Download },
    { id: "qr", label: "QR Poster", icon: Printer },
    { id: "settings", label: "Settings", icon: Settings },
    { id: "password", label: "Password", icon: Shield },
  ];
  if (user.role === "master") {
    tabs.push({ id: "builders", label: "Builders", icon: UserPlus });
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-orange-600">
            Owner-Builder admin
          </p>
          <h1 className="text-2xl font-bold text-slate-900">
            {settings?.site_name || "Site gate"}
          </h1>
          <p className="text-sm text-slate-500">
            Signed in as {user.username} ({user.role})
            {user.role === "owner" && user.site_slug ? ` · ${user.site_slug}` : null}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onLogout()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <LogOut className="h-4 w-4" />
          Log out
        </button>
      </div>

      {user.role === "master" ? (
        <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 print:hidden">
          <div className="min-w-[240px] flex-1">
            <label className={labelClass} htmlFor="ob-site-switcher">
              Site switcher (Master)
            </label>
            <select
              id="ob-site-switcher"
              value={siteSlug}
              disabled={busy || sites.length === 0}
              onChange={(event) => void onSwitchSite(event.target.value)}
              className={inputClass}
            >
              {sites.length === 0 ? (
                <option value={siteSlug}>No sites yet</option>
              ) : (
                sites.map((site) => (
                  <option key={site.site_slug} value={site.site_slug}>
                    {site.owner_username || "Unassigned"} — {site.site_name} ({site.site_slug})
                  </option>
                ))
              )}
            </select>
          </div>
          <button
            type="button"
            onClick={() => {
              setTab("builders");
              setError(null);
              setMessage(null);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <UserPlus className="h-4 w-4" />
            Add owner-builder
          </button>
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap gap-2 print:hidden">
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setError(null);
                setMessage(null);
              }}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold",
                tab === item.id
                  ? "bg-orange-600 text-white"
                  : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
              )}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {error ? (
        <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 print:hidden">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 print:hidden">
          {message}
        </p>
      ) : null}

      {tab === "muster" ? (
        <section className={cn(cardClass, "p-4")}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Live on-site headcount</h2>
              <p className="text-sm text-slate-500">Emergency muster list</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-orange-100 px-3 py-1 text-sm font-bold text-orange-800">
                {onSite.length} on site
              </span>
              <button
                type="button"
                onClick={() => void refreshMuster()}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={cn("h-4 w-4", busy && "animate-spin")} />
                Refresh
              </button>
            </div>
          </div>

          {onSite.length === 0 ? (
            <p className="text-sm text-slate-500">Nobody is currently signed in.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-2 py-2">Name</th>
                    <th className="px-2 py-2">Type</th>
                    <th className="px-2 py-2">Company</th>
                    <th className="px-2 py-2">Mobile</th>
                    <th className="px-2 py-2">Signed in</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {onSite.map((row) => (
                    <tr key={row.id} className="border-b border-slate-100">
                      <td className="px-2 py-2 font-semibold text-slate-900">{row.full_name}</td>
                      <td className="px-2 py-2 capitalize text-slate-600">{row.visitor_type}</td>
                      <td className="px-2 py-2 text-slate-600">{row.company_name}</td>
                      <td className="px-2 py-2">
                        <a
                          href={`tel:${row.mobile_number}`}
                          className="inline-flex items-center gap-1 font-medium text-orange-700 hover:underline"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          {row.mobile_number}
                        </a>
                      </td>
                      <td className="px-2 py-2 text-slate-600">{formatAu(row.signed_in_at)}</td>
                      <td className="px-2 py-2 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void openEvidence(row)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Evidence
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onAdminSignOut(row.id)}
                          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          Sign out
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {tab === "register" ? (
        <section className={cn(cardClass, "space-y-4 p-4")}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Sign-in register</h2>
              <p className="text-sm text-slate-500">Searchable history for SafeWork NSW archiving</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    register,
                    `owner-builder-register-${siteSlug}-${fromDate}-to-${toDate}.csv`
                  )
                }
                className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-700"
              >
                <Download className="h-4 w-4" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={zipBusy}
                onClick={() => void downloadDocumentsZip()}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {zipBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Archive className="h-4 w-4" />
                )}
                Download Documents (.ZIP)
              </button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <div>
              <label className={labelClass}>From</label>
              <input
                type="date"
                value={fromDate}
                onChange={(event) => setFromDate(event.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>To</label>
              <input
                type="date"
                value={toDate}
                onChange={(event) => setToDate(event.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>Visitor type</label>
              <select
                value={visitorType}
                onChange={(event) =>
                  setVisitorType(event.target.value as ObVisitorType | "all")
                }
                className={inputClass}
              >
                <option value="all">All</option>
                <option value="contractor">Contractor</option>
                <option value="visitor">Visitor</option>
                <option value="delivery">Delivery</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Search</label>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Name, company…"
                className={inputClass}
              />
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void loadRegister()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Apply filters
          </button>

          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-2 py-2">In</th>
                  <th className="px-2 py-2">Out</th>
                  <th className="px-2 py-2">Name</th>
                  <th className="px-2 py-2">Company</th>
                  <th className="px-2 py-2">Type</th>
                  <th className="px-2 py-2">Mobile</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {register.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-2 py-2 text-slate-600">{formatAu(row.signed_in_at)}</td>
                    <td className="px-2 py-2 text-slate-600">
                      {row.signed_out_at
                        ? `${formatAu(row.signed_out_at)}${row.auto_signed_out ? " (auto)" : ""}`
                        : "On site"}
                    </td>
                    <td className="px-2 py-2 font-semibold text-slate-900">{row.full_name}</td>
                    <td className="px-2 py-2 text-slate-600">{row.company_name}</td>
                    <td className="px-2 py-2 capitalize text-slate-600">{row.visitor_type}</td>
                    <td className="px-2 py-2 text-slate-600">{row.mobile_number}</td>
                    <td className="px-2 py-2 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void openEvidence(row)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Evidence
                      </button>
                      {!row.signed_out_at ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onAdminSignOut(row.id)}
                          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          Sign out
                        </button>
                      ) : null}
                      {user.role === "master" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onDelete(row.id)}
                          className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {register.length === 0 ? (
              <p className="py-6 text-sm text-slate-500">No matching sign-ins.</p>
            ) : null}
          </div>
        </section>
      ) : null}

      {tab === "qr" ? (
        <section className={cn(cardClass, "p-4")}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Printable gate QR poster</h2>
              <p className="text-sm text-slate-500">A4-ready for gate display</p>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-700"
            >
              <Printer className="h-4 w-4" />
              Print A4
            </button>
          </div>

          <div className="mx-auto max-w-[210mm] rounded-xl border border-slate-200 bg-white p-8 text-center print:max-w-none print:border-0 print:p-0">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-600">
              Site sign-in / sign-out
            </p>
            <h3 className="mt-2 text-3xl font-bold text-slate-900">
              {settings?.site_name || "Owner-Builder Site"}
            </h3>
            <p className="mt-2 text-base text-slate-600">
              {settings?.site_address || "Site address"}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Principal Contractor: {settings?.principal_contractor_name || "—"}
            </p>

            <div className="mx-auto mt-8 flex w-fit justify-center rounded-2xl border border-slate-200 bg-white p-4">
              <QRCodeSVG value={qrHref} size={260} level="M" includeMargin />
            </div>

            <p className="mt-6 text-lg font-semibold text-slate-900">
              Scan to sign in or sign out
            </p>
            <p className="mt-2 text-sm text-slate-500 break-all">{qrHref}</p>
            <div className="mt-8 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
              <p className="font-semibold">24-hour emergency phone</p>
              <p className="text-xl font-bold text-slate-900">
                {settings?.emergency_contact_phone || "—"}
              </p>
              <p className="mt-2 text-slate-600">
                Assembly point: {settings?.assembly_point || "—"}
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {tab === "settings" ? (
        <form onSubmit={onSaveSettings} className={cn(cardClass, "space-y-4 p-4")}>
          <div>
            <h2 className="text-lg font-bold text-slate-900">Site settings</h2>
            <p className="text-sm text-slate-500">
              Used on the gate induction screen and printable QR poster
            </p>
          </div>
          <Field label="Site name" value={siteName} onChange={setSiteName} required />
          <Field label="Site address" value={siteAddress} onChange={setSiteAddress} required />
          <Field
            label="Principal contractor name"
            value={principal}
            onChange={setPrincipal}
            required
          />
          <Field
            label="24-hour emergency phone"
            value={emergencyPhone}
            onChange={setEmergencyPhone}
            required
          />
          <Field
            label="Assembly point"
            value={assemblyPoint}
            onChange={setAssemblyPoint}
            required
          />
          <div>
            <label className={labelClass}>Site induction / rules text</label>
            <textarea
              value={siteRules}
              onChange={(event) => setSiteRules(event.target.value)}
              rows={8}
              className={cn(inputClass, "min-h-[160px]")}
              required
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Save settings
          </button>
        </form>
      ) : null}

      {tab === "password" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <form onSubmit={onChangeOwnPassword} className={cn(cardClass, "space-y-4 p-4")}>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Change your password</h2>
              <p className="text-sm text-slate-500">Updates the password for {user.username}</p>
            </div>
            <Field
              label="Current password"
              value={currentPassword}
              onChange={setCurrentPassword}
              type="password"
              required
            />
            <Field
              label="New password"
              value={newPassword}
              onChange={setNewPassword}
              type="password"
              required
            />
            <Field
              label="Confirm new password"
              value={confirmPassword}
              onChange={setConfirmPassword}
              type="password"
              required
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Update password
            </button>
          </form>

          {user.role === "master" ? (
            <form onSubmit={onResetSelectedOwner} className={cn(cardClass, "space-y-4 p-4")}>
              <div>
                <h2 className="text-lg font-bold text-slate-900">Reset selected owner password</h2>
                <p className="text-sm text-slate-500">
                  Master-only · currently selected site{" "}
                  <span className="font-semibold text-slate-700">{siteSlug}</span>
                  {selectedSite?.owner_username
                    ? ` (${selectedSite.owner_username})`
                    : " — no owner linked"}
                </p>
              </div>
              <Field
                label={
                  selectedSite?.owner_username
                    ? `New password for ${selectedSite.owner_username}`
                    : "New password for selected owner"
                }
                value={resetOwnerPassword}
                onChange={setResetOwnerPassword}
                type="password"
                required
              />
              <button
                type="submit"
                disabled={busy || !selectedSite?.owner_username}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Reset owner password
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {tab === "builders" && user.role === "master" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <form onSubmit={onCreateOwner} className={cn(cardClass, "space-y-4 p-4")}>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Add new owner-builder</h2>
              <p className="text-sm text-slate-500">
                Creates an isolated site slug, settings row, and owner login
              </p>
            </div>
            <Field
              label="Username"
              value={newUsername}
              onChange={setNewUsername}
              required
            />
            <Field
              label="Temporary password"
              value={newTempPassword}
              onChange={setNewTempPassword}
              type="password"
              required
            />
            <Field
              label="Site name"
              value={newSiteName}
              onChange={setNewSiteName}
              required
            />
            <Field
              label="Site address (optional)"
              value={newSiteAddress}
              onChange={setNewSiteAddress}
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              Create owner-builder
            </button>
          </form>

          <div className={cn(cardClass, "space-y-4 p-4")}>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Created account details</h2>
              <p className="text-sm text-slate-500">
                Copy these and send them to the new owner-builder
              </p>
            </div>
            {createdAccount ? (
              <div className="space-y-3 text-sm text-slate-700">
                <p>
                  <span className="font-semibold">Username:</span> {createdAccount.username}
                </p>
                <p>
                  <span className="font-semibold">Temporary password:</span>{" "}
                  {createdAccount.temporaryPassword}
                </p>
                <p>
                  <span className="font-semibold">Site slug:</span> {createdAccount.siteSlug}
                </p>
                <p className="break-all">
                  <span className="font-semibold">QR gate URL:</span>{" "}
                  {origin
                    ? gateUrl(origin, createdAccount.siteSlug)
                    : createdAccount.gatePath}
                </p>
                <p className="break-all text-slate-500">
                  Login: {origin ? `${origin}/owner-builder/login` : "/owner-builder/login"}
                </p>
                <button
                  type="button"
                  onClick={() => void onSwitchSite(createdAccount.siteSlug)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Open this site in dashboard
                </button>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                Create an account to see the gate URL and login details here.
              </p>
            )}

            {sites.length > 0 ? (
              <div className="border-t border-slate-100 pt-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Existing sites
                </p>
                <ul className="space-y-2 text-sm text-slate-700">
                  {sites.map((site) => (
                    <li key={site.site_slug} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {site.owner_username || "Unassigned"} — {site.site_name}{" "}
                        <span className="text-slate-400">({site.site_slug})</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void onSwitchSite(site.site_slug)}
                        className="text-xs font-semibold text-orange-600 hover:text-orange-700"
                      >
                        Switch
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {evidenceRow ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden">
          <div className={cn(cardClass, "max-h-[90vh] w-full max-w-2xl overflow-y-auto p-4")}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Evidence — {evidenceRow.full_name}
                </h3>
                <p className="text-sm text-slate-500">
                  In {formatAu(evidenceRow.signed_in_at)}
                  {evidenceRow.signed_out_at
                    ? ` · Out ${formatAu(evidenceRow.signed_out_at)}`
                    : " · Still on site"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEvidenceRow(null);
                  setDocUrls({ white_card: null, high_risk: null, swms: null });
                  setDocsError(null);
                }}
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              {docsLoading ? (
                <p className="inline-flex items-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
                  Loading secure document previews…
                </p>
              ) : null}
              {docsError ? (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {docsError}
                </p>
              ) : null}

              <DocumentPreview
                title="White Card"
                hasFile={Boolean(evidenceRow.white_card_photo_url)}
                url={docUrls.white_card}
                isPdf={docMeta.white_card}
              />
              <DocumentPreview
                title="High Risk Licence"
                hasFile={Boolean(evidenceRow.high_risk_licence_photo_url)}
                url={docUrls.high_risk}
                isPdf={docMeta.high_risk}
              />
              <DocumentPreview
                title="SWMS"
                hasFile={Boolean(evidenceRow.swms_document_url)}
                url={docUrls.swms}
                isPdf={docMeta.swms}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Sign-in signature
                  </p>
                  {evidenceRow.sign_in_signature ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={evidenceRow.sign_in_signature}
                      alt="Sign-in signature"
                      className="mt-2 rounded-lg border border-slate-200 bg-white object-contain"
                    />
                  ) : (
                    <p className="mt-1 text-sm text-slate-500">No sign-in signature.</p>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Sign-out signature
                  </p>
                  {evidenceRow.sign_out_signature ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={evidenceRow.sign_out_signature}
                      alt="Sign-out signature"
                      className="mt-2 rounded-lg border border-slate-200 bg-white object-contain"
                    />
                  ) : (
                    <p className="mt-1 text-sm text-slate-500">No sign-out signature yet.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DocumentPreview({
  title,
  hasFile,
  url,
  isPdf,
}: {
  title: string;
  hasFile: boolean;
  url: string | null;
  isPdf: boolean;
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</p>
      {!hasFile ? (
        <p className="mt-1 text-sm text-slate-500">Not uploaded.</p>
      ) : url ? (
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-2">
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Eye className="h-3.5 w-3.5" />
              View
            </a>
            <a
              href={url}
              download
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </a>
          </div>
          {isPdf ? (
            <iframe
              title={`${title} PDF`}
              src={url}
              className="h-64 w-full rounded-lg border border-slate-200 bg-white"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt={title}
              className="max-h-72 rounded-lg border border-slate-200 object-contain"
            />
          )}
        </div>
      ) : (
        <p className="mt-1 text-sm text-slate-500">Unable to load preview.</p>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  required,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: "text" | "password";
}) {
  return (
    <div>
      <label className={labelClass}>
        {label}
        {required ? " *" : ""}
      </label>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={inputClass}
        required={required}
      />
    </div>
  );
}
