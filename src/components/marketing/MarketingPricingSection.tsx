"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import {
  marketingBodyClass,
  marketingGlassCardClass,
  marketingHeadingClass,
  marketingMutedClass,
  marketingOrangeBadgeClass,
  marketingPrimaryButtonClass,
} from "@/components/marketing/marketing-theme";
import { cn } from "@/lib/utils";

const DOCKET_TIERS = [
  {
    id: "starter",
    label: "Starter",
    workers: "Up to 5 workers",
    price: "$49",
    period: "/ month",
    detail: "Starter (Up to 5 workers) — $49 / month",
  },
  {
    id: "team",
    label: "Team",
    workers: "Up to 15 workers",
    price: "$119",
    period: "/ month",
    detail: "Team (Up to 15 workers) — $119 / month",
    featured: true,
  },
  {
    id: "fleet",
    label: "Fleet",
    workers: "Up to 35 workers",
    price: "$199",
    period: "/ month",
    detail: "Fleet (Up to 35 workers) — $199 / month",
  },
  {
    id: "large",
    label: "Large Crew",
    workers: "Up to 50 workers",
    price: "$269",
    period: "/ month",
    detail: "Large Crew (Up to 50 workers) — $269 / month",
  },
  {
    id: "enterprise",
    label: "Over 50",
    workers: "Over 50 workers",
    price: "Price to be agreed",
    period: "",
    detail: "Over 50 workers — enterprise rate to be agreed",
    enterprise: true,
  },
] as const;

export default function MarketingPricingSection() {
  const [selectedTier, setSelectedTier] = useState<(typeof DOCKET_TIERS)[number]["id"]>("team");
  const active = useMemo(
    () => DOCKET_TIERS.find((tier) => tier.id === selectedTier) ?? DOCKET_TIERS[1],
    [selectedTier]
  );

  const docketsEnquireHref = `/contact?interest=dockets&tier=${encodeURIComponent(active.label)}&subject=${encodeURIComponent(`Digital Day Dockets enquiry — ${active.detail}`)}&message=${encodeURIComponent(`I'd like to enquire about Digital Day Dockets.\nPreferred plan: ${active.detail}`)}`;
  const ownerBuilderEnquireHref =
    "/contact?interest=owner-builder-gate&subject=" +
    encodeURIComponent("Owner-Builder QR Gate — $249 one-off") +
    "&message=" +
    encodeURIComponent(
      "I'd like to get started with the Owner-Builder QR Gate ($249 AUD one-off, up to 18 months)."
    );
  const customEnquireHref =
    "/contact?interest=custom&subject=" +
    encodeURIComponent("Camp Management / Custom Build quote") +
    "&message=" +
    encodeURIComponent(
      "I'd like a custom quote for Camp Management and/or custom-built construction software."
    );

  return (
    <section id="pricing" className="border-t border-[rgba(148,163,184,0.16)] bg-[#0F172A] px-4 py-16">
      <div className="mx-auto max-w-6xl">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#38BDF8]">
          Simple fixed pricing
        </p>
        <h2 className={`mt-3 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
          Transparent pricing. No surprise enterprise invoices.
        </h2>
        <p className={`mt-3 max-w-2xl text-base ${marketingBodyClass}`}>
          Fixed one-off for Owner-Builder Gate. Clear monthly tiers for Digital Day Dockets.
          Camp and custom builds are quoted to fit your project.
        </p>

        <div className="mt-10 grid gap-5 lg:grid-cols-2">
          <article className={`${marketingGlassCardClass} marketing-fade-up`}>
            <span className={marketingOrangeBadgeClass}>Fixed one-off</span>
            <h3 className="mt-4 text-xl font-bold text-[#F8FAFC]">Owner-Builder QR Gate</h3>
            <p className="mt-3 flex items-end gap-2">
              <span className="text-4xl font-extrabold text-[#F8FAFC]">$249</span>
              <span className={`pb-1 text-sm ${marketingMutedClass}`}>AUD one-off</span>
            </p>
            <p className={`mt-1 text-sm ${marketingBodyClass}`}>
              Covers your full build, up to 18 months.
            </p>
            <ul className={`mt-5 space-y-2 text-sm ${marketingBodyClass}`}>
              {[
                "Unlimited gate sign-ins / outs",
                "White Card, High-Risk Licence & SWMS uploads",
                "Digital signatures + printable A4 gate QR poster",
                "CSV & .ZIP document exports",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#F97316]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <Link
              href={ownerBuilderEnquireHref}
              className={`${marketingPrimaryButtonClass} mt-6 inline-flex items-center gap-2`}
            >
              Get Started
              <ArrowRight className="h-4 w-4" />
            </Link>
          </article>

          <article className={`${marketingGlassCardClass} marketing-fade-up marketing-fade-up-delay`}>
            <span className={marketingOrangeBadgeClass}>Fixed monthly · Unlimited dockets</span>
            <h3 className="mt-4 text-xl font-bold text-[#F8FAFC]">Digital Day Dockets</h3>
            <p className={`mt-2 text-sm ${marketingBodyClass}`}>
              Unlimited dockets · Same Site-Bolt mobile app · Client sign-on-glass · Custom
              company letterhead PDF &amp; Excel reports.
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              {DOCKET_TIERS.map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => setSelectedTier(tier.id)}
                  className={cn(
                    "rounded-lg px-3 py-2 text-xs font-semibold transition",
                    selectedTier === tier.id
                      ? "bg-[#F97316] text-white"
                      : "border border-[rgba(148,163,184,0.28)] bg-[#0F172A] text-[#CBD5E1] hover:border-[#F97316]/50"
                  )}
                >
                  {tier.label}
                </button>
              ))}
            </div>

            <div className="mt-5 rounded-xl border border-[rgba(148,163,184,0.2)] bg-[#131C31] p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#94A3B8]">
                {active.workers}
              </p>
              <p className="mt-2 flex flex-wrap items-end gap-2">
                <span className="text-3xl font-extrabold text-[#F8FAFC]">{active.price}</span>
                {active.period ? (
                  <span className={`pb-1 text-sm ${marketingMutedClass}`}>{active.period}</span>
                ) : null}
              </p>
              {"enterprise" in active && active.enterprise ? (
                <p className={`mt-2 text-sm ${marketingBodyClass}`}>
                  Contact us for a tailored enterprise rate.
                </p>
              ) : null}
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {DOCKET_TIERS.filter((tier) => !("enterprise" in tier && tier.enterprise)).map(
                (tier) => (
                  <button
                    key={`card-${tier.id}`}
                    type="button"
                    onClick={() => setSelectedTier(tier.id)}
                    className={cn(
                      "rounded-xl border px-3 py-3 text-left transition",
                      selectedTier === tier.id
                        ? "border-[#F97316]/60 bg-[#F97316]/10"
                        : "border-[rgba(148,163,184,0.18)] bg-[#0F172A]/50 hover:border-sky-400/40",
                      "featured" in tier && tier.featured && selectedTier !== tier.id
                        ? "ring-1 ring-[#F97316]/30"
                        : ""
                    )}
                  >
                    <p className="text-sm font-bold text-[#F8FAFC]">{tier.label}</p>
                    <p className={`text-xs ${marketingMutedClass}`}>{tier.workers}</p>
                    <p className="mt-1 text-sm font-semibold text-[#FB923C]">
                      {tier.price}
                      {tier.period}
                    </p>
                  </button>
                )
              )}
            </div>

            <Link
              href={docketsEnquireHref}
              className={`${marketingPrimaryButtonClass} mt-6 inline-flex items-center gap-2`}
            >
              Enquire / Book a Demo
              <ArrowRight className="h-4 w-4" />
            </Link>
          </article>
        </div>

        <div
          className={`${marketingGlassCardClass} marketing-fade-up mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between`}
        >
          <div>
            <h3 className="text-lg font-bold text-[#F8FAFC]">
              Need Camp Management or Custom-Built Construction Software?
            </h3>
            <p className={`mt-1 text-sm ${marketingBodyClass}`}>
              Priced to suit your project size and workflow.
            </p>
          </div>
          <Link
            href={customEnquireHref}
            className={`${marketingPrimaryButtonClass} inline-flex shrink-0 items-center gap-2`}
          >
            Request a Custom Quote
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
