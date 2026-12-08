"use client";

import Link from "next/link";
import {
  ArrowRight,
  Building2,
  ClipboardList,
  QrCode,
  Tent,
} from "lucide-react";
import AnimatedPriceTag from "@/components/marketing/AnimatedPriceTag";
import MarketingChrome from "@/components/marketing/MarketingChrome";
import MarketingPricingSection from "@/components/marketing/MarketingPricingSection";
import TechAmbientBackdrop from "@/components/marketing/TechAmbientBackdrop";
import {
  DocketsSignatureMockup,
  HeroGateMockup,
  OwnerBuilderZipMockup,
} from "@/components/marketing/MarketingUiMockups";
import {
  marketingBodyClass,
  marketingGlassCardClass,
  marketingHeadingClass,
  marketingMutedClass,
  marketingOrangeBadgeClass,
  marketingPrimaryButtonClass,
  marketingSectionAltClass,
} from "@/components/marketing/marketing-theme";

const PRODUCTS = [
  {
    href: "/contact?interest=dockets&subject=Digital%20Day%20Dockets%20enquiry",
    title: "Digital Day Dockets",
    badge: "Fixed Pricing",
    icon: ClipboardList,
    accent: "orange" as const,
    description:
      "Paperless day dockets in the Site-Bolt mobile app with real-time on-glass client signatures, unsigned docket alerts, and branded Company Letterhead PDF & Excel exports.",
    cta: "Enquire about dockets",
    mockup: "dockets" as const,
  },
  {
    href: "/owner-builder-gate",
    title: "Owner-Builder QR Gate",
    badge: "Fixed Pricing",
    icon: QrCode,
    accent: "orange" as const,
    description:
      "Simple NSW WHS-compliant QR gate sign-in/out, mandatory White Card, High-Risk Licence & SWMS uploads, live headcount, and .ZIP exports.",
    cta: "Learn more",
    mockup: "owner-builder" as const,
  },
  {
    href: "/camp-management",
    title: "Camp Management",
    badge: "Custom Quote",
    icon: Tent,
    accent: "sky" as const,
    description:
      "Workforce camp accommodation, room allocations, and roster tracking for remote construction and civil teams.",
    cta: "View camp suite",
    mockup: null,
  },
  {
    href: "/platform",
    title: "Site-Bolt Workforce & Custom Builds",
    badge: "Custom Quote",
    icon: Building2,
    accent: "sky" as const,
    description:
      "Full timesheets, NSW pay rules, MYOB exports, or bespoke construction software built to your workflow.",
    cta: "View platform",
    mockup: null,
  },
] as const;

export default function MarketingHomePage() {
  return (
    <MarketingChrome>
      <main>
        <TechAmbientBackdrop>
          <section className="relative">
            <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 md:grid-cols-[1.1fr_0.9fr] md:items-center md:py-20 lg:py-24">
              <div className="marketing-fade-up">
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#38BDF8]">
                  Site-Bolt
                </p>
                <h1
                  className={`mt-4 max-w-xl text-4xl leading-[1.08] sm:text-5xl ${marketingHeadingClass}`}
                >
                  Built for the Site. Priced for the Real World.
                </h1>
                <p className={`mt-5 max-w-xl text-lg font-semibold text-[#FB923C]`}>
                  Digital day dockets, owner-builder QR gates, camps, and workforce tools —
                  without the custom-built price tag.
                </p>
                <p className={`mt-5 max-w-xl text-base sm:text-lg ${marketingBodyClass}`}>
                  Site-Bolt is practical, purpose-built operations software for real
                  construction, civil, and remote site teams.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="#pricing" className={marketingPrimaryButtonClass}>
                    See fixed pricing
                  </Link>
                  <Link
                    href="/contact"
                    className="inline-flex items-center gap-2 rounded-lg border border-[rgba(148,163,184,0.28)] bg-[#1E293B]/60 px-5 py-3 text-sm font-semibold text-[#F8FAFC] backdrop-blur-md transition hover:border-sky-400/50 hover:text-[#38BDF8]"
                  >
                    Talk to us
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>

              <div className="marketing-fade-up marketing-fade-up-delay flex w-full flex-col items-center gap-6 sm:gap-8">
                <div className="w-full max-w-sm shrink-0">
                  <AnimatedPriceTag />
                </div>
                <div className="w-full max-w-[280px] shrink-0">
                  <HeroGateMockup />
                </div>
              </div>
            </div>
          </section>
        </TechAmbientBackdrop>

        <section id="products" className={marketingSectionAltClass}>
          <div className="mx-auto max-w-6xl">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#38BDF8]">
              Product suite
            </p>
            <h2 className={`mt-3 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              Four clear Site-Bolt solutions
            </h2>
            <p className={`mt-3 max-w-2xl text-base ${marketingBodyClass}`}>
              Fixed-price dockets and owner-builder gate, plus camp and full workforce /
              custom builds when you need them.
            </p>

            <div className="mt-10 grid gap-4 md:grid-cols-2">
              {PRODUCTS.map((product) => {
                const Icon = product.icon;
                return (
                  <Link
                    key={product.title}
                    href={product.href}
                    className={`${marketingGlassCardClass} marketing-fade-up group flex flex-col outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <span
                        className={
                          product.accent === "orange"
                            ? "inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#F97316]/15 text-[#F97316]"
                            : "inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#38BDF8]/15 text-[#38BDF8]"
                        }
                      >
                        <Icon className="h-5 w-5" />
                      </span>
                      <span
                        className={
                          product.badge === "Fixed Pricing"
                            ? marketingOrangeBadgeClass
                            : "inline-flex rounded-full border border-sky-400/40 bg-sky-400/10 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#38BDF8]"
                        }
                      >
                        {product.badge}
                      </span>
                    </div>
                    <h3 className="mt-4 text-xl font-bold text-[#F8FAFC]">{product.title}</h3>
                    <p className={`mt-3 flex-1 text-sm ${marketingBodyClass}`}>
                      {product.description}
                    </p>
                    {product.mockup === "dockets" ? (
                      <div className="mt-5">
                        <DocketsSignatureMockup />
                      </div>
                    ) : null}
                    {product.mockup === "owner-builder" ? (
                      <div className="mt-5">
                        <OwnerBuilderZipMockup />
                      </div>
                    ) : null}
                    <span
                      className={
                        product.accent === "orange"
                          ? "mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#FB923C] transition group-hover:gap-3"
                          : "mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#38BDF8] transition group-hover:gap-3"
                      }
                    >
                      {product.cta}
                      <ArrowRight className="h-4 w-4" />
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        </section>

        <MarketingPricingSection />

        <section className="border-t border-[rgba(148,163,184,0.16)] bg-[#0B1120] px-4 py-14">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className={`text-2xl ${marketingHeadingClass}`}>
                Ready to pick a plan or talk through a custom build?
              </h2>
              <p className={`mt-2 max-w-xl text-sm ${marketingMutedClass}`}>
                Tell us about dockets, owner-builder gate, camps, or a tailored Site-Bolt
                workflow — we&apos;ll map the right fit.
              </p>
            </div>
            <Link
              href="/contact"
              className={`${marketingPrimaryButtonClass} inline-flex shrink-0 items-center gap-2`}
            >
              Contact / Enquire
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </main>
    </MarketingChrome>
  );
}
