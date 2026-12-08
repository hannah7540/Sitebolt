"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, LogIn, LogOut, Upload } from "lucide-react";
import SignaturePad from "@/components/forms/SignaturePad";
import { obGetPublicSiteSettingsAction } from "@/app/actions/owner-builder";
import { compressImageForUpload } from "@/lib/owner-builder/compress-image";
import { formatObNswDateTime } from "@/lib/owner-builder/time";
import type { ObLookupProfile, ObSiteSettings, ObVisitorType } from "@/lib/owner-builder/types";
import { cardClass, inputClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

type Tab = "in" | "out";
type ReturningChoice = "yes" | "no" | null;

export default function GateCheckInOut({ siteSlug }: { siteSlug: string }) {
  const [tab, setTab] = useState<Tab>("in");
  const [settings, setSettings] = useState<ObSiteSettings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(true);

  const [returningChoice, setReturningChoice] = useState<ReturningChoice>(null);
  const [lookupMobile, setLookupMobile] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [hasWhiteCardOnFile, setHasWhiteCardOnFile] = useState(false);
  const [reuseWhiteCardPhoto, setReuseWhiteCardPhoto] = useState(false);
  const [hasHighRiskOnFile, setHasHighRiskOnFile] = useState(false);
  const [reuseHighRiskPhoto, setReuseHighRiskPhoto] = useState(false);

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
  const [signInSignature, setSignInSignature] = useState<string | null>(null);
  const [whiteCardFile, setWhiteCardFile] = useState<File | null>(null);
  const [whiteCardPreview, setWhiteCardPreview] = useState<string | null>(null);
  const [highRiskFile, setHighRiskFile] = useState<File | null>(null);
  const [swmsFile, setSwmsFile] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedInAt, setSignedInAt] = useState<string | null>(null);

  const [outMobile, setOutMobile] = useState("");
  const [outLastFour, setOutLastFour] = useState("");
  const [outName, setOutName] = useState("");
  const [outSignature, setOutSignature] = useState<string | null>(null);
  const [outMessage, setOutMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingSettings(true);
    void (async () => {
      const result = await obGetPublicSiteSettingsAction(siteSlug);
      if (cancelled) return;
      setSettings(result.settings);
      setSettingsError(result.error);
      setLoadingSettings(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [siteSlug]);

  useEffect(() => {
    if (!whiteCardFile) {
      setWhiteCardPreview(null);
      return;
    }
    const url = URL.createObjectURL(whiteCardFile);
    setWhiteCardPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [whiteCardFile]);

  const isContractor = visitorType === "contractor";
  const showFullForm = returningChoice === "no" || returningChoice === "yes";

  const siteTitle = useMemo(
    () => settings?.site_name || "Owner-Builder Site",
    [settings]
  );

  const applyProfile = (profile: ObLookupProfile) => {
    setVisitorType(profile.visitor_type);
    setFullName(profile.full_name);
    setCompanyName(profile.company_name);
    setMobileNumber(profile.mobile_number);
    setTradeRole(profile.trade_role || "");
    setWhiteCardNumber(profile.white_card_number || "");
    setHighRiskLicence(profile.high_risk_licence || "");
    setEmergencyContactName(profile.emergency_contact_name || "");
    setEmergencyContactPhone(profile.emergency_contact_phone || "");
    setHasWhiteCardOnFile(profile.has_white_card_photo);
    setReuseWhiteCardPhoto(profile.has_white_card_photo);
    setHasHighRiskOnFile(profile.has_high_risk_licence_photo);
    setReuseHighRiskPhoto(profile.has_high_risk_licence_photo);
  };

  const resetSignInForm = () => {
    setReturningChoice(null);
    setLookupMobile("");
    setLookupMessage(null);
    setHasWhiteCardOnFile(false);
    setReuseWhiteCardPhoto(false);
    setHasHighRiskOnFile(false);
    setReuseHighRiskPhoto(false);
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
    setSignInSignature(null);
    setWhiteCardFile(null);
    setHighRiskFile(null);
    setSwmsFile(null);
  };

  const onLookup = async () => {
    setLookingUp(true);
    setLookupMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/owner-builder/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteSlug, mobileNumber: lookupMobile }),
      });
      const data = (await response.json()) as {
        found?: boolean;
        profile?: ObLookupProfile;
        error?: string;
      };
      if (!response.ok) {
        setLookupMessage(data.error || "Lookup failed.");
        return;
      }
      if (!data.found || !data.profile) {
        setLookupMessage(
          "No previous record found for that number—please fill in your details below."
        );
        setHasWhiteCardOnFile(false);
        setReuseWhiteCardPhoto(false);
        setHasHighRiskOnFile(false);
        setReuseHighRiskPhoto(false);
        setMobileNumber(lookupMobile);
        return;
      }
      applyProfile(data.profile);
      setLookupMessage("Details found and pre-filled. Confirm everything is still correct.");
    } catch (cause) {
      setLookupMessage(cause instanceof Error ? cause.message : "Lookup failed.");
    } finally {
      setLookingUp(false);
    }
  };

  const uploadDocument = async (
    file: File,
    kind: "white_card" | "high_risk" | "swms"
  ): Promise<{ path: string | null; error: string | null }> => {
    const isPdf =
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    const compressed = isPdf ? file : await compressImageForUpload(file);
    const form = new FormData();
    form.set("siteSlug", siteSlug);
    form.set("kind", kind);
    const uploadName = isPdf
      ? file.name || "document.pdf"
      : file.name.replace(/\.\w+$/, ".jpg") || `${kind}.jpg`;
    form.set(
      "file",
      new File([compressed], uploadName, {
        type: isPdf ? "application/pdf" : "image/jpeg",
      })
    );
    const response = await fetch("/api/owner-builder/upload-white-card", {
      method: "POST",
      body: form,
    });
    const data = (await response.json()) as { path?: string; error?: string };
    if (!response.ok || !data.path) {
      return { path: null, error: data.error || "Upload failed." };
    }
    return { path: data.path, error: null };
  };

  const uploadWhiteCardIfNeeded = async (): Promise<{
    path: string | null;
    reuse: boolean;
    error: string | null;
  }> => {
    if (!isContractor) return { path: null, reuse: false, error: null };
    if (whiteCardFile) {
      const uploaded = await uploadDocument(whiteCardFile, "white_card");
      return { path: uploaded.path, reuse: false, error: uploaded.error };
    }
    if (reuseWhiteCardPhoto && hasWhiteCardOnFile) {
      return { path: null, reuse: true, error: null };
    }
    return { path: null, reuse: false, error: "White Card photo is required for contractors." };
  };

  const onSignIn = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      if (!inductionAcknowledged) {
        setError("You must acknowledge the site induction before signing in.");
        return;
      }
      if (!signInSignature) {
        setError("Please sign in the signature box before submitting.");
        return;
      }

      const photo = await uploadWhiteCardIfNeeded();
      if (photo.error) {
        setError(photo.error);
        return;
      }

      let highRiskPath: string | null = null;
      let reuseHighRisk = false;
      if (isContractor && highRiskFile) {
        const uploaded = await uploadDocument(highRiskFile, "high_risk");
        if (uploaded.error) {
          setError(uploaded.error);
          return;
        }
        highRiskPath = uploaded.path;
      } else if (isContractor && reuseHighRiskPhoto && hasHighRiskOnFile) {
        reuseHighRisk = true;
      }

      let swmsPath: string | null = null;
      if (isContractor && swmsFile) {
        const uploaded = await uploadDocument(swmsFile, "swms");
        if (uploaded.error) {
          setError(uploaded.error);
          return;
        }
        swmsPath = uploaded.path;
      }

      const response = await fetch("/api/owner-builder/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          siteSlug,
          visitorType,
          fullName,
          companyName,
          mobileNumber,
          purpose,
          tradeRole,
          whiteCardNumber,
          whiteCardPhotoUrl: photo.path,
          reuseWhiteCardPhoto: photo.reuse,
          highRiskLicence,
          highRiskLicencePhotoUrl: highRiskPath,
          reuseHighRiskLicencePhoto: reuseHighRisk,
          emergencyContactName,
          emergencyContactPhone,
          swmsAcknowledged,
          swmsDocumentUrl: swmsPath,
          inductionAcknowledged,
          signInSignature,
        }),
      });
      const data = (await response.json()) as {
        signIn?: { signed_in_at?: string };
        error?: string;
      };
      if (!response.ok || !data.signIn?.signed_in_at) {
        setError(data.error || "Sign-in failed.");
        return;
      }
      setSignedInAt(data.signIn.signed_in_at);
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
      if (!outSignature) {
        setError("Please sign in the signature box to complete sign out.");
        return;
      }
      const response = await fetch("/api/owner-builder/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          siteSlug,
          mobileNumber: outMobile || null,
          lastFour: outLastFour || null,
          fullName: outName || null,
          signOutSignature: outSignature,
        }),
      });
      const data = (await response.json()) as {
        signedOut?: number;
        error?: string;
      };
      if (!response.ok || data.error) {
        setError(data.error || "Sign-out failed.");
        return;
      }
      setOutMessage(
        `Signed out successfully (${data.signedOut} open record${data.signedOut === 1 ? "" : "s"}).`
      );
      setOutMobile("");
      setOutLastFour("");
      setOutName("");
      setOutSignature(null);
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
            Sign-in time (NSW):{" "}
            <span className="font-semibold text-slate-900">
              {formatObNswDateTime(signedInAt)}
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
            tab === "in" ? "bg-orange-600 text-white" : "text-slate-600 hover:bg-slate-50"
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
            tab === "out" ? "bg-orange-600 text-white" : "text-slate-600 hover:bg-slate-50"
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
            <p className="text-sm font-semibold text-slate-900">
              Have you been to this site before?
            </p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setReturningChoice("yes");
                  setLookupMessage(null);
                  setError(null);
                }}
                className={cn(
                  "rounded-lg border px-3 py-2.5 text-sm font-semibold",
                  returningChoice === "yes"
                    ? "border-orange-300 bg-orange-50 text-orange-800"
                    : "border-slate-200 bg-white text-slate-700"
                )}
              >
                Yes, I&apos;ve been here before
              </button>
              <button
                type="button"
                onClick={() => {
                  setReturningChoice("no");
                  setLookupMessage(null);
                  setHasWhiteCardOnFile(false);
                  setReuseWhiteCardPhoto(false);
                  setHasHighRiskOnFile(false);
                  setReuseHighRiskPhoto(false);
                  setError(null);
                }}
                className={cn(
                  "rounded-lg border px-3 py-2.5 text-sm font-semibold",
                  returningChoice === "no"
                    ? "border-orange-300 bg-orange-50 text-orange-800"
                    : "border-slate-200 bg-white text-slate-700"
                )}
              >
                No, first time
              </button>
            </div>
          </div>

          {returningChoice === "yes" ? (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <Field
                label="Mobile number"
                value={lookupMobile}
                onChange={setLookupMobile}
                required
                inputMode="tel"
              />
              <button
                type="button"
                disabled={lookingUp || !lookupMobile.trim()}
                onClick={() => void onLookup()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {lookingUp ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Find My Details
              </button>
              {lookupMessage ? (
                <p className="text-sm text-slate-700">{lookupMessage}</p>
              ) : null}
              {hasWhiteCardOnFile ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                    White Card photo already on file
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-orange-700">
                    <Upload className="h-3.5 w-3.5" />
                    Upload a new photo
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0] ?? null;
                        setWhiteCardFile(file);
                        if (file) setReuseWhiteCardPhoto(false);
                      }}
                    />
                  </label>
                </div>
              ) : null}
              {hasHighRiskOnFile ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                    High Risk Licence on file
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-orange-700">
                    <Upload className="h-3.5 w-3.5" />
                    Upload a new one
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0] ?? null;
                        setHighRiskFile(file);
                        if (file) setReuseHighRiskPhoto(false);
                      }}
                    />
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}

          {showFullForm ? (
            <>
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
              <Field
                label="Company name"
                value={companyName}
                onChange={setCompanyName}
                required
              />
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
                  <div>
                    <label className={labelClass}>White Card photo *</label>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className={inputClass}
                      required={!hasWhiteCardOnFile && !whiteCardFile}
                      onChange={(event) => {
                        const file = event.target.files?.[0] ?? null;
                        setWhiteCardFile(file);
                        if (file) setReuseWhiteCardPhoto(false);
                      }}
                    />
                    {whiteCardPreview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={whiteCardPreview}
                        alt="White Card preview"
                        className="mt-2 max-h-40 rounded-lg border border-slate-200 object-contain"
                      />
                    ) : null}
                  </div>
                  <Field
                    label="High-risk work licence (optional)"
                    value={highRiskLicence}
                    onChange={setHighRiskLicence}
                  />
                  <div>
                    <label className={labelClass}>
                      High Risk Work Licence photo / PDF (optional)
                    </label>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      capture="environment"
                      className={inputClass}
                      onChange={(event) => {
                        const file = event.target.files?.[0] ?? null;
                        setHighRiskFile(file);
                        if (file) setReuseHighRiskPhoto(false);
                      }}
                    />
                    {highRiskFile ? (
                      <p className="mt-1 text-xs text-slate-500">{highRiskFile.name}</p>
                    ) : hasHighRiskOnFile && reuseHighRiskPhoto ? (
                      <p className="mt-1 text-xs font-semibold text-emerald-700">On file</p>
                    ) : null}
                  </div>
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
                  <div>
                    <label className={labelClass}>SWMS document upload (optional)</label>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      className={inputClass}
                      onChange={(event) => setSwmsFile(event.target.files?.[0] ?? null)}
                    />
                    {swmsFile ? (
                      <p className="mt-1 text-xs text-slate-500">{swmsFile.name}</p>
                    ) : null}
                  </div>
                </>
              ) : null}

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-sm font-semibold text-slate-900">
                  Site rules &amp; company information
                </p>
                <p className="mt-1 whitespace-pre-wrap text-xs text-slate-600">
                  {settings?.site_rules_text || "Site rules will appear here once configured."}
                </p>
                <p className="mt-2 text-xs text-slate-600">
                  <strong>PPE:</strong> Hard hat, hi-vis, and safety boots in all work areas.
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  <strong>Emergency exits / assembly point:</strong>{" "}
                  {settings?.assembly_point || "See site supervisor"}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  <strong>Principal Contractor:</strong>{" "}
                  {settings?.principal_contractor_name || "—"}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  <strong>24-hour emergency phone:</strong>{" "}
                  {settings?.emergency_contact_phone || "—"}
                </p>
                <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={inductionAcknowledged}
                    onChange={(event) => setInductionAcknowledged(event.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-orange-600"
                    required
                  />
                  <span>
                    I acknowledge the site induction, PPE rules, emergency exits, and assembly
                    point.
                  </span>
                </label>
              </div>

              <SignaturePad
                label="Sign here to confirm (required every visit)"
                value={signInSignature}
                required
                onChange={setSignInSignature}
              />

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
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LogIn className="h-4 w-4" />
                )}
                Sign in to site
              </button>
            </>
          ) : null}
        </form>
      ) : (
        <form onSubmit={onSignOut} className={cn(cardClass, "space-y-4 p-4")}>
          <p className="text-sm text-slate-600">
            Sign out privately using your mobile number. Other people&apos;s details are never
            shown.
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

          <SignaturePad
            label="Sign here to complete sign out"
            value={outSignature}
            required
            onChange={setOutSignature}
          />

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
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogOut className="h-4 w-4" />
            )}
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
