"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Download,
  Loader2,
  LogOut,
  Phone,
  Printer,
  RefreshCw,
  Settings,
  Shield,
  Users,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  obAdminSignOutAction,
  obChangePasswordAction,
  obDeleteSignInAction,
  obGetSessionAction,
  obGetSiteSettingsAction,
  obListOnSiteAction,
  obListRegisterAction,
  obLogoutAction,
  obSaveSiteSettingsAction,
} from "@/app/actions/owner-builder";
import type {
  ObSignIn,
  ObSiteSettings,
  ObUser,
  ObVisitorType,
} from "@/lib/owner-builder/types";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";
import { cardClass, inputClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

type AdminTab = "muster" | "register" | "qr" | "settings" | "password";

function formatAu(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-AU");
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
    "signed_in_at",
    "signed_out_at",
    "auto_signed_out",
    "visitor_type",
    "full_name",
    "company_name",
    "mobile_number",
    "purpose",
    "trade_role",
    "white_card_number",
    "high_risk_licence",
    "emergency_contact_name",
    "emergency_contact_phone",
    "swms_acknowledged",
    "induction_acknowledged",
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
        row.signed_in_at,
        row.signed_out_at,
        row.auto_signed_out,
        row.visitor_type,
        row.full_name,
        row.company_name,
        row.mobile_number,
        row.purpose,
        row.trade_role,
        row.white_card_number,
        row.high_risk_licence,
        row.emergency_contact_name,
        row.emergency_contact_phone,
        row.swms_acknowledged,
        row.induction_acknowledged,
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
  const [resetNikPassword, setResetNikPassword] = useState("");

  const [origin, setOrigin] = useState("");

  const siteSlug = settings?.site_slug || OB_DEFAULT_SITE_SLUG;
  const qrHref = origin ? gateUrl(origin, siteSlug) : `/owner-builder/gate/${siteSlug}`;

  const applySettingsForm = useCallback((next: ObSiteSettings | null) => {
    setSettings(next);
    setSiteName(next?.site_name ?? "");
    setSiteAddress(next?.site_address ?? "");
    setPrincipal(next?.principal_contractor_name ?? "");
    setEmergencyPhone(next?.emergency_contact_phone ?? "");
    setAssemblyPoint(next?.assembly_point ?? "");
    setSiteRules(next?.site_rules_text ?? "");
  }, []);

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

      const [settingsResult, musterResult] = await Promise.all([
        obGetSiteSettingsAction(OB_DEFAULT_SITE_SLUG),
        obListOnSiteAction(OB_DEFAULT_SITE_SLUG),
      ]);

      if (settingsResult.error) setError(settingsResult.error);
      applySettingsForm(settingsResult.settings);

      if (musterResult.error) setError(musterResult.error);
      setOnSite(musterResult.rows);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load admin.");
    } finally {
      setLoading(false);
    }
  }, [applySettingsForm, router]);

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
      setRegister(result.rows);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (tab === "register" && user) {
      void loadRegister();
    }
    // intentionally re-run when filters/tab change after auth
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, user]);

  const onAdminSignOut = async (id: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await obAdminSignOutAction(id);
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
      const result = await obDeleteSignInAction(id);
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

  const onResetNik = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await obChangePasswordAction({
        newPassword: resetNikPassword,
        targetUsername: "Nik",
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setResetNikPassword("");
      setMessage("Nik's password has been reset.");
    } finally {
      setBusy(false);
    }
  };

  const onLogout = async () => {
    await obLogoutAction();
    router.replace("/owner-builder/login");
    router.refresh();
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
                      <td className="px-2 py-2 text-right">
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
                    <td className="px-2 py-2 text-right">
                      {!row.signed_out_at ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onAdminSignOut(row.id)}
                          className="mr-2 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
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
            <form onSubmit={onResetNik} className={cn(cardClass, "space-y-4 p-4")}>
              <div>
                <h2 className="text-lg font-bold text-slate-900">Reset Nik&apos;s password</h2>
                <p className="text-sm text-slate-500">Master-only override</p>
              </div>
              <Field
                label="New password for Nik"
                value={resetNikPassword}
                onChange={setResetNikPassword}
                type="password"
                required
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Reset Nik password
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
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
