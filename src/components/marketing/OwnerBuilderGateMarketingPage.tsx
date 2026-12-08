"use client";

import Link from "next/link";
import {
  ArrowRight,
  Check,
  ClipboardList,
  FileArchive,
  IdCard,
  QrCode,
  ShieldCheck,
  Users,
} from "lucide-react";
import MarketingChrome from "@/components/marketing/MarketingChrome";
import TechAmbientBackdrop from "@/components/marketing/TechAmbientBackdrop";
import {
  marketingBadgeClass,
  marketingBodyClass,
  marketingGhostButtonClass,
  marketingGlassCardClass,
  marketingHeadingClass,
  marketingMutedClass,
  marketingOrangeBadgeClass,
  marketingPrimaryButtonClass,
  marketingSectionAltClass,
  marketingSectionClass,
} from "@/components/marketing/marketing-theme";

const ENQUIRE_HREF = "/contact?interest=owner-builder-gate";

const FEATURES = [
  {
    icon: QrCode,
    title: "Instant QR Gate Sign-In & Out",
    body: "Trades, visitors, and deliveries scan at the gate on their phone—no app download required.",
  },
  {
    icon: IdCard,
    title: "Mandatory White Card, Licence & SWMS Uploads",
    body: "Capture photos or PDFs of White Cards, High-Risk Work Licences, and subcontractor SWMS before work starts.",
  },
  {
    icon: ShieldCheck,
    title: "Site Rules & Digital Signatures",
    body: "Every visitor acknowledges your site rules, PPE, and emergency assembly point and signs on screen for both Sign In and Sign Out.",
  },
  {
    icon: ClipboardList,
    title: "Fast Returning-Visitor Lookup",
    body: "Regular tradies enter their mobile number to prepopulate their own details in seconds (privacy-locked so nobody can see other workers' info).",
  },
  {
    icon: Users,
    title: "Live Emergency Headcount",
    body: "View who is currently on site from your phone at any time, with 1-click sign-out for anyone who forgets.",
  },
  {
    icon: FileArchive,
    title: "Audit-Ready Exports & Printable Gate Poster",
    body: "Export your full sign-in register to CSV, download all White Cards, Licences, and SWMS in a single organized .ZIP file, and print your A4 gate QR poster straight from the dashboard.",
  },
] as const;

const SETUP_STEPS = [
  {
    step: "01",
    title: "We set up your private site portal & QR code.",
  },
  {
    step: "02",
    title: "Laminate and zip-tie your A4 QR poster to the site fence.",
  },
  {
    step: "03",
    title: "Track every trade, White Card, and SWMS from your phone.",
  },
] as const;

export default function OwnerBuilderGateMarketingPage() {
  return (
    <MarketingChrome activeHref="/owner-builder-gate">
      <main>
        <TechAmbientBackdrop>
          <section className="relative">
            <div className="mx-auto max-w-6xl px-4 py-16 md:py-24">
              <p className={marketingOrangeBadgeClass}>
                Owner-Builder QR Site Sign-In{" "}
                <span className="mx-2 text-[#F97316]/50">//</span> NSW WHS Ready
              </p>
              <h1
                className={`mt-5 max-w-4xl text-4xl leading-tight sm:text-5xl ${marketingHeadingClass}`}
              >
                Simple QR Site Sign-In Built for Australian Owner-Builders
              </h1>
              <p className={`mt-5 max-w-3xl text-base sm:text-lg ${marketingBodyClass}`}>
                Meet your WHS Principal Contractor record-keeping duties without paper sign-in
                books or expensive commercial subscriptions. Print your gate QR poster and go live
                in minutes.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href={ENQUIRE_HREF} className={marketingPrimaryButtonClass}>
                  Get Started / Enquire Now
                </Link>
                <a href="#features" className={marketingGhostButtonClass}>
                  See what&apos;s included
                  <ArrowRight className="h-4 w-4" />
                </a>
              </div>
              <p className={`mt-6 max-w-2xl text-sm ${marketingMutedClass}`}>
                Built for owner-builders who need compliant gate records—not bloated enterprise
                software.
              </p>
            </div>
          </section>
        </TechAmbientBackdrop>

        <section id="features" className={marketingSectionClass}>
          <div className="mx-auto max-w-6xl">
            <p className={marketingBadgeClass}>Key Features</p>
            <h2 className={`mt-4 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              Everything you need at the gate — already built
            </h2>
            <p className={`mt-3 max-w-3xl text-base ${marketingBodyClass}`}>
              Capture who is on site, prove induction and documentation, and keep SafeWork-ready
              records without chasing paper books at knock-off.
            </p>
            <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((item) => {
                const Icon = item.icon;
                return (
                  <article key={item.title} className={marketingGlassCardClass}>
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#F97316]/15 text-[#F97316]">
                      <Icon className="h-5 w-5" />
                    </span>
                    <h3 className="mt-4 font-bold text-[#F8FAFC]">{item.title}</h3>
                    <p className={`mt-2 text-sm ${marketingBodyClass}`}>{item.body}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className={marketingSectionAltClass}>
          <div className="mx-auto max-w-6xl">
            <p className={marketingOrangeBadgeClass}>Who It&apos;s For</p>
            <h2 className={`mt-4 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              Simple setup in three steps
            </h2>
            <p className={`mt-3 max-w-3xl text-base ${marketingBodyClass}`}>
              Ideal for NSW owner-builders acting as Principal Contractor who need a fast,
              phone-friendly gate process for trades, visitors, and deliveries.
            </p>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {SETUP_STEPS.map((item) => (
                <article key={item.step} className={marketingGlassCardClass}>
                  <p className="text-[11px] font-extrabold tracking-[0.16em] text-[#F97316]">
                    {item.step}
                  </p>
                  <p className="mt-3 text-base font-bold leading-snug text-[#F8FAFC]">
                    {item.title}
                  </p>
                </article>
              ))}
            </div>
            <ul className="mt-8 grid gap-3 md:grid-cols-2">
              {[
                "No app downloads for contractors — scan and go",
                "Privacy-safe sign-out by mobile (no shared visitor lists)",
                "Live muster headcount when you need it most",
                "CSV register + ZIP document pack for audits",
              ].map((point) => (
                <li
                  key={point}
                  className={`flex items-start gap-2 text-sm text-[#CBD5E1] ${marketingGlassCardClass} p-4`}
                >
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#F97316]" />
                  {point}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-t border-[rgba(148,163,184,0.16)] bg-[#0F172A] px-4 py-14">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className={`text-2xl sm:text-3xl ${marketingHeadingClass}`}>
                Ready to run your gate the right way?
              </h2>
              <p className={`mt-2 max-w-xl text-sm ${marketingMutedClass}`}>
                Enquire for setup on your build — we&apos;ll provision your private portal and QR
                poster so you can go live quickly.
              </p>
            </div>
            <Link
              href={ENQUIRE_HREF}
              className={`${marketingPrimaryButtonClass} inline-flex shrink-0 items-center gap-2`}
            >
              Enquire / Request Setup
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </main>
    </MarketingChrome>
  );
}
