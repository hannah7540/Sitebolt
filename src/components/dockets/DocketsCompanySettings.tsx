"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Save } from "lucide-react";
import {
  uploadOrganisationLetterhead,
  uploadOrganisationLogo,
  validateOrganisationLetterheadFile,
  validateOrganisationLogoFile,
} from "@/lib/company-asset-upload";
import {
  fetchOrganisationFromApi,
  saveOrganisationToApi,
} from "@/lib/organisation-api-client";
import { cardClass, inputClass, labelClass } from "@/lib/ui-classes";
import { cn } from "@/lib/utils";

export default function DocketsCompanySettings() {
  const logoRef = useRef<HTMLInputElement>(null);
  const letterheadRef = useRef<HTMLInputElement>(null);
  const [companyName, setCompanyName] = useState("");
  const [abn, setAbn] = useState("");
  const [address, setAddress] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [letterheadUrl, setLetterheadUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { organisation, error: loadError } = await fetchOrganisationFromApi();
      if (loadError || !organisation) throw new Error(loadError || "Failed to load company.");
      setCompanyName(organisation.company_name);
      setAbn(organisation.abn);
      setAddress(organisation.address);
      setLogoUrl(organisation.logo_url);
      setLetterheadUrl(organisation.letterhead_url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load company.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const { organisation, error: saveError } = await saveOrganisationToApi({
        company_name: companyName,
        abn,
        address,
        logo_url: logoUrl,
        letterhead_url: letterheadUrl,
      });
      if (saveError || !organisation) throw new Error(saveError || "Save failed.");
      setCompanyName(organisation.company_name);
      setAbn(organisation.abn);
      setAddress(organisation.address);
      setLogoUrl(organisation.logo_url);
      setLetterheadUrl(organisation.letterhead_url);
      setMessage("Company details saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  };

  const onUploadLogo = async (file: File | null) => {
    if (!file) return;
    const validation = validateOrganisationLogoFile(file);
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const uploaded = await uploadOrganisationLogo(file);
      if (uploaded.error || !uploaded.url) throw new Error(uploaded.error || "Upload failed.");
      setLogoUrl(uploaded.url);
      setMessage("Logo uploaded. Save to persist.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Logo upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const onUploadLetterhead = async (file: File | null) => {
    if (!file) return;
    const validation = validateOrganisationLetterheadFile(file);
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const uploaded = await uploadOrganisationLetterhead(file);
      if (uploaded.error || !uploaded.url) throw new Error(uploaded.error || "Upload failed.");
      setLetterheadUrl(uploaded.url);
      setMessage("Letterhead uploaded. Save to persist.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Letterhead upload failed.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <p className="inline-flex items-center gap-2 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
        Loading company…
      </p>
    );
  }

  return (
    <form onSubmit={onSave} className={cn(cardClass, "max-w-2xl space-y-4 p-5")}>
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Company</h1>
        <p className="text-sm text-slate-500">
          Branding used on dockets and the worker portal for this company only.
        </p>
      </div>

      <div>
        <label className={labelClass}>Company full name *</label>
        <input
          className={inputClass}
          value={companyName}
          onChange={(event) => setCompanyName(event.target.value)}
          required
        />
      </div>
      <div>
        <label className={labelClass}>ABN</label>
        <input
          className={inputClass}
          value={abn}
          onChange={(event) => setAbn(event.target.value)}
        />
      </div>
      <div>
        <label className={labelClass}>Address</label>
        <textarea
          className={cn(inputClass, "min-h-[88px]")}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClass}>Company logo</label>
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="Logo" className="mb-2 h-16 object-contain" />
          ) : null}
          <input
            ref={logoRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => void onUploadLogo(event.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            onClick={() => logoRef.current?.click()}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Upload logo
          </button>
        </div>
        <div>
          <label className={labelClass}>Company letterhead (PNG/JPG/PDF)</label>
          {letterheadUrl ? (
            <p className="mb-2 break-all text-xs text-slate-500">{letterheadUrl}</p>
          ) : null}
          <input
            ref={letterheadRef}
            type="file"
            accept="image/*,application/pdf"
            className="hidden"
            onChange={(event) => void onUploadLetterhead(event.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            onClick={() => letterheadRef.current?.click()}
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Upload letterhead
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {message}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save company
      </button>
    </form>
  );
}
