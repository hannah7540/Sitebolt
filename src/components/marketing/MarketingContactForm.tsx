"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2 } from "lucide-react";
import { SALES_ENQUIRY_TEAM_SIZES } from "@/lib/sales-enquiry";
import {
  marketingBodyClass,
  marketingGlassCardClass,
  marketingHeadingClass,
  marketingMutedClass,
  marketingPrimaryButtonClass,
} from "@/components/marketing/marketing-theme";
import { cn } from "@/lib/utils";

export const CONTACT_INTEREST_OPTIONS = [
  {
    id: "dockets",
    label: "Digital Day Dockets",
  },
  {
    id: "owner-builder-gate",
    label: "Owner-Builder QR Gate",
  },
  {
    id: "platform",
    label: "Site-Bolt Workforce / Custom Builds",
  },
  {
    id: "camp",
    label: "Camp Management Suite",
  },
  {
    id: "both",
    label: "Both / Full Suite",
  },
  {
    id: "custom",
    label: "Custom Feature / Tailored Build",
  },
] as const;

export type ContactInterestId = (typeof CONTACT_INTEREST_OPTIONS)[number]["id"];

const fieldClass =
  "w-full rounded-lg border border-[rgba(148,163,184,0.28)] bg-[#0F172A] px-3 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]";

const labelClass = "mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#94A3B8]";

function normalizeInterest(value: string | null): ContactInterestId {
  const raw = String(value ?? "").trim().toLowerCase();
  if (
    raw === "dockets" ||
    raw === "day-dockets" ||
    raw === "day_dockets" ||
    raw === "digital-day-dockets"
  ) {
    return "dockets";
  }
  if (raw === "platform" || raw === "core" || raw === "site" || raw === "workforce") {
    return "platform";
  }
  if (raw === "camp" || raw === "camp-management" || raw === "accommodation") {
    return "camp";
  }
  if (
    raw === "owner-builder-gate" ||
    raw === "owner_builder_gate" ||
    raw === "owner-builder" ||
    raw === "ob-gate" ||
    raw === "qr-gate"
  ) {
    return "owner-builder-gate";
  }
  if (raw === "both" || raw === "full" || raw === "suite") return "both";
  if (raw === "custom" || raw === "custom_build" || raw === "tailored") return "custom";
  return "platform";
}

function buildPrefillMessage(searchParams: URLSearchParams): string {
  const explicit = String(searchParams.get("message") ?? "").trim();
  if (explicit) return explicit;
  const subject = String(searchParams.get("subject") ?? "").trim();
  const tier = String(searchParams.get("tier") ?? "").trim();
  const parts: string[] = [];
  if (subject) parts.push(subject);
  if (tier) parts.push(`Preferred docket plan: ${tier}`);
  return parts.join("\n");
}

function interestLabel(id: ContactInterestId): string {
  return CONTACT_INTEREST_OPTIONS.find((item) => item.id === id)?.label ?? id;
}

function buildEnquiryPayload(form: {
  fullName: string;
  companyName: string;
  workEmail: string;
  phone: string;
  teamSize: string;
  interest: ContactInterestId;
  message: string;
}) {
  const interestLine = `Interest: ${interestLabel(form.interest)}`;
  const notes = [interestLine, form.message.trim()].filter(Boolean).join("\n\n");

  if (form.interest === "custom") {
    return {
      fullName: form.fullName,
      companyName: form.companyName,
      workEmail: form.workEmail,
      phone: form.phone,
      teamSize: form.teamSize || undefined,
      modules: ["custom_build"],
      notes,
      enquiryType: "custom_build" as const,
    };
  }

  return {
    fullName: form.fullName,
    companyName: form.companyName,
    workEmail: form.workEmail,
    phone: form.phone,
    teamSize: form.teamSize,
    modules: ["all"],
    notes,
    enquiryType: "general" as const,
  };
}

export default function MarketingContactForm() {
  const searchParams = useSearchParams();
  const initialInterest = useMemo(
    () => normalizeInterest(searchParams.get("interest")),
    [searchParams]
  );
  const initialMessage = useMemo(
    () => buildPrefillMessage(searchParams),
    [searchParams]
  );

  const [form, setForm] = useState({
    fullName: "",
    companyName: "",
    workEmail: "",
    phone: "",
    teamSize: "",
    interest: initialInterest,
    message: initialMessage,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    setErrors({});

    try {
      const response = await fetch("/api/enquire", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildEnquiryPayload(form)),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        errors?: Record<string, string>;
      };

      if (!response.ok) {
        setErrors(payload.errors ?? {});
        setSubmitError(payload.error ?? "Unable to send your enquiry.");
        return;
      }

      setSuccess(true);
    } catch {
      setSubmitError("Unable to send your enquiry. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (success) {
    return (
      <div className={`${marketingGlassCardClass} text-center`}>
        <CheckCircle2 className="mx-auto h-12 w-12 text-[#F97316]" />
        <h2 className={`mt-4 text-2xl ${marketingHeadingClass}`}>Enquiry received</h2>
        <p className={`mt-3 text-sm ${marketingBodyClass}`}>
          Thank you. Your brief has been sent to the Site-Bolt team — we&apos;ll be in touch
          shortly.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className={`${marketingGlassCardClass} space-y-5`}>
      <div>
        <h2 className={`text-2xl ${marketingHeadingClass}`}>Contact / Enquire</h2>
        <p className={`mt-2 text-sm ${marketingMutedClass}`}>
          Tell us what you need. We reply from the same team that builds Site-Bolt.
        </p>
      </div>

      <fieldset>
        <legend className={labelClass}>What are you looking for?</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {CONTACT_INTEREST_OPTIONS.map((option) => (
            <label
              key={option.id}
              className={cn(
                "flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-3 text-sm transition",
                form.interest === option.id
                  ? "border-[#F97316]/60 bg-[#F97316]/10 text-[#F8FAFC]"
                  : "border-[rgba(148,163,184,0.22)] bg-[#0F172A]/60 text-[#CBD5E1] hover:border-sky-400/40"
              )}
            >
              <input
                type="radio"
                name="interest"
                value={option.id}
                checked={form.interest === option.id}
                onChange={() =>
                  setForm((current) => ({ ...current, interest: option.id }))
                }
                className="mt-0.5 accent-[#F97316]"
              />
              <span className="font-semibold">{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="contact-name" className={labelClass}>
            Name
          </label>
          <input
            id="contact-name"
            className={fieldClass}
            value={form.fullName}
            onChange={(event) =>
              setForm((current) => ({ ...current, fullName: event.target.value }))
            }
            autoComplete="name"
            required
          />
          {errors.fullName ? (
            <p className="mt-1 text-xs text-red-400">{errors.fullName}</p>
          ) : null}
        </div>
        <div>
          <label htmlFor="contact-company" className={labelClass}>
            Company
          </label>
          <input
            id="contact-company"
            className={fieldClass}
            value={form.companyName}
            onChange={(event) =>
              setForm((current) => ({ ...current, companyName: event.target.value }))
            }
            autoComplete="organization"
            required
          />
          {errors.companyName ? (
            <p className="mt-1 text-xs text-red-400">{errors.companyName}</p>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="contact-email" className={labelClass}>
            Email
          </label>
          <input
            id="contact-email"
            type="email"
            className={fieldClass}
            value={form.workEmail}
            onChange={(event) =>
              setForm((current) => ({ ...current, workEmail: event.target.value }))
            }
            autoComplete="email"
            required
          />
          {errors.workEmail ? (
            <p className="mt-1 text-xs text-red-400">{errors.workEmail}</p>
          ) : null}
        </div>
        <div>
          <label htmlFor="contact-phone" className={labelClass}>
            Phone
          </label>
          <input
            id="contact-phone"
            type="tel"
            className={fieldClass}
            value={form.phone}
            onChange={(event) =>
              setForm((current) => ({ ...current, phone: event.target.value }))
            }
            autoComplete="tel"
            required
          />
          {errors.phone ? (
            <p className="mt-1 text-xs text-red-400">{errors.phone}</p>
          ) : null}
        </div>
      </div>

      <div>
        <label htmlFor="contact-size" className={labelClass}>
          Approximate Team / Room Size
        </label>
        <select
          id="contact-size"
          className={fieldClass}
          value={form.teamSize}
          onChange={(event) =>
            setForm((current) => ({ ...current, teamSize: event.target.value }))
          }
          required={form.interest !== "custom"}
        >
          <option value="">Select size</option>
          {SALES_ENQUIRY_TEAM_SIZES.map((size) => (
            <option key={size} value={size}>
              {size === "1-49"
                ? "1–49 people / rooms"
                : size === "50-99"
                  ? "50–99 people / rooms"
                  : "100+ people / rooms"}
            </option>
          ))}
        </select>
        {errors.teamSize ? (
          <p className="mt-1 text-xs text-red-400">{errors.teamSize}</p>
        ) : null}
      </div>

      <div>
        <label htmlFor="contact-message" className={labelClass}>
          Message / Requirements
        </label>
        <textarea
          id="contact-message"
          className={`${fieldClass} min-h-[140px] resize-y`}
          value={form.message}
          onChange={(event) =>
            setForm((current) => ({ ...current, message: event.target.value }))
          }
          placeholder="Sites, camps, compliance needs, timelines…"
          required={form.interest === "custom"}
        />
        {errors.notes ? (
          <p className="mt-1 text-xs text-red-400">{errors.notes}</p>
        ) : null}
      </div>

      {submitError ? (
        <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {submitError}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className={`${marketingPrimaryButtonClass} inline-flex w-full items-center justify-center gap-2 disabled:opacity-60 sm:w-auto`}
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {submitting ? "Sending…" : "Send enquiry"}
      </button>
    </form>
  );
}
