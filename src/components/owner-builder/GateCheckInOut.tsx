"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, LogIn, LogOut } from "lucide-react";
import {
  obGateSignInAction,
  obGateSignOutAction,
  obGetSiteSettingsAction,
} from "@/app/actions/owner-builder";
import type { ObSiteSettings, ObVisitorType } from "@/lib/owner-builder/types";
import { cardClass, inputClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

type Tab = "in" | "out";

export default function GateCheckInOut({ siteSlug }: { siteSlug: string }) {
  const [tab, setTab] = useState<Tab>("in");
  const [settings, setSettings] = useState<ObSiteSettings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(true);

  const [visitorType, setVisitorType] = useState<ObVisitorType>("contractor");
  const [fullName, setFullName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [purpose, setPurpose] = useState("");
  const [tradeRole, setTradeRole] = useState("");
  const [whiteCardNumber, setWhiteCardNumber] = useState("");
  const [highRiskLicence, setHighRiskLicence] = useState("");
  const [emergencyContactName, setEmergencyContactName] = useState("");
  const [emergencyContactPhone, setEmergencyContactPhone] = useState("");
  const [swmsAcknowledged, setSwmsAcknowledged] = useState(false);
  const [inductionAcknowledged, setInductionAcknowledged] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedInAt, setSignedInAt] = useState<string | null>(null);

  const [outMobile, setOutMobile] = useState("");
  const [outLastFour, setOutLastFour] = useState("");
  const [outName, setOutName] = useState("");
  const [outMessage, setOutMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingSettings(true);
    void (async () => {
      const result = await obGetSiteSettingsAction(siteSlug);
      if (cancelled) return;
      setSettings(result.settings);
      setSettingsError(result.error);
      setLoadingSettings(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [siteSlug]);

  const isContractor = visitorType === "contractor";

  const siteTitle = useMemo(
    () => settings?.site_name || "Owner-Builder Site",
    [settings]
  );

  const resetSignInForm = () => {
    setFullName("");
    setCompanyName("");
    setMobileNumber("");
    setPurpose("");
    setTradeRole("");
    setWhiteCardNumber("");
    setHighRiskLicence("");
    setEmergencyContactName("");
    setEmergencyContactPhone("");
    setSwmsAcknowledged(false);
    setInductionAcknowledged(false);
  };

  const onSignIn = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result = await obGateSignInAction({
        siteSlug,
        visitorType,
        fullName,
        companyName,
        mobileNumber,
        purpose,
        tradeRole,
        whiteCardNumber,
        highRiskLicence,
        emergencyContactName,
        emergencyContactPhone,
        swmsAcknowledged,
        inductionAcknowledged,
      });
      if (result.error || !result.signIn) {
        setError(result.error || "Sign-in failed.");
        return;
      }
      setSignedInAt(result.signIn.signed_in_at);
      resetSignInForm();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const onSignOut = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setOutMessage(null);
    try {
      const result = await obGateSignOutAction({
        siteSlug,
        mobileNumber: outMobile || null,
        lastFour: outLastFour || null,
        fullName: outName || null,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setOutMessage(
        `Signed out successfully (${result.signedOut} open record${result.signedOut === 1 ? "" : "s"}).`
      );
      setOutMobile("");
      setOutLastFour("");
      setOutName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-out failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (signedInAt) {
    return (
      <div className="mx-auto w-full max-w-lg px-4 py-8">
        <div className={cn(cardClass, "space-y-4 p-6 text-center")}>
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">You are signed in</h1>
          <p className="text-sm text-slate-600">
            Sign-in time:{" "}
            <span className="font-semibold text-slate-900">
              {new Date(signedInAt).toLocaleString("en-AU")}
            </span>
          </p>
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Remember to scan this QR code again and use <strong>Sign Out</strong> when leaving site.
          </p>
          <button
            type="button"
            onClick={() => {
              setSignedInAt(null);
              setTab("out");
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-lg px-4 py-6">
      <div className="mb-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-orange-600">
          NSW WHS site gate
        </p>
        <h1 className="text-2xl font-bold text-slate-900">{siteTitle}</h1>
        {settings?.site_address ? (
          <p className="mt-1 text-sm text-slate-600">{settings.site_address}</p>
        ) : null}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-white p-1 shadow-sm ring-1 ring-slate-200">
        <button
          type="button"
          onClick={() => {
            setTab("in");
            setError(null);
            setOutMessage(null);
          }}
          className={cn(
            "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold",
            tab === "in"
              ? "bg-orange-600 text-white"
              : "text-slate-600 hover:bg-slate-50"
          )}
        >
          <LogIn className="h-4 w-4" />
          Sign In
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("out");
            setError(null);
            setOutMessage(null);
          }}
          className={cn(
            "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold",
            tab === "out"
              ? "bg-orange-600 text-white"
              : "text-slate-600 hover:bg-slate-50"
          )}
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </div>

      {loadingSettings ? (
        <p className="inline-flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
          Loading site details…
        </p>
      ) : null}
      {settingsError ? (
        <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {settingsError}
        </p>
      ) : null}

      {tab === "in" ? (
        <form onSubmit={onSignIn} className={cn(cardClass, "space-y-4 p-4")}>
          <div>
            <p className={labelClass}>Visitor type</p>
            <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  ["contractor", "Contractor / Trade"],
                  ["visitor", "Visitor"],
                  ["delivery", "Delivery"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setVisitorType(value)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-sm font-semibold",
                    visitorType === value
                      ? "border-orange-300 bg-orange-50 text-orange-800"
                      : "border-slate-200 bg-white text-slate-700"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <Field label="Full name" value={fullName} onChange={setFullName} required />
          <Field label="Company name" value={companyName} onChange={setCompanyName} required />
          <Field
            label="Mobile number"
            value={mobileNumber}
            onChange={setMobileNumber}
            required
            inputMode="tel"
          />
          <Field label="Purpose of visit" value={purpose} onChange={setPurpose} required />

          {isContractor ? (
            <>
              <Field label="Trade / role" value={tradeRole} onChange={setTradeRole} required />
              <Field
                label="White Card number"
                value={whiteCardNumber}
                onChange={setWhiteCardNumber}
                required
              />
              <Field
                label="High-risk work licence (optional)"
                value={highRiskLicence}
                onChange={setHighRiskLicence}
              />
              <Field
                label="Emergency contact name"
                value={emergencyContactName}
                onChange={setEmergencyContactName}
                required
              />
              <Field
                label="Emergency contact phone"
                value={emergencyContactPhone}
                onChange={setEmergencyContactPhone}
                required
                inputMode="tel"
              />

              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={swmsAcknowledged}
                  onChange={(event) => setSwmsAcknowledged(event.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-orange-600"
                />
                <span>SWMS in place (if performing high-risk work)</span>
              </label>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-sm font-semibold text-slate-900">Site induction</p>
                <p className="mt-1 whitespace-pre-wrap text-xs text-slate-600">
                  {settings?.site_rules_text || "Site rules will appear here once configured."}
                </p>
                <p className="mt-2 text-xs text-slate-600">
                  <strong>PPE:</strong> Hard hat, hi-vis, safety boots in work areas.
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  <strong>Assembly point:</strong>{" "}
                  {settings?.assembly_point || "See site supervisor"}
                </p>
                <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={inductionAcknowledged}
                    onChange={(event) => setInductionAcknowledged(event.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-orange-600"
                    required
                  />
                  <span>I acknowledge the site induction, PPE rules, and assembly point.</span>
                </label>
              </div>
            </>
          ) : null}

          {error ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogIn className="h-4 w-4" />}
            Sign in to site
          </button>
        </form>
      ) : (
        <form onSubmit={onSignOut} className={cn(cardClass, "space-y-4 p-4")}>
          <p className="text-sm text-slate-600">
            Sign out privately using your mobile number. Other people&apos;s details are never shown.
          </p>
          <Field
            label="Mobile number"
            value={outMobile}
            onChange={setOutMobile}
            inputMode="tel"
          />
          <div className="rounded-lg border border-dashed border-slate-300 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Or use last 4 digits + name
            </p>
            <Field
              label="Last 4 digits of mobile"
              value={outLastFour}
              onChange={setOutLastFour}
              inputMode="numeric"
            />
            <div className="mt-3">
              <Field label="Full name" value={outName} onChange={setOutName} />
            </div>
          </div>

          {error ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </p>
          ) : null}
          {outMessage ? (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              {outMessage}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            Sign out
          </button>
        </form>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  required,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  inputMode?: "tel" | "numeric" | "text";
}) {
  return (
    <div>
      <label className={labelClass}>
        {label}
        {required ? " *" : ""}
      </label>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={inputClass}
        required={required}
        inputMode={inputMode}
      />
    </div>
  );
}
