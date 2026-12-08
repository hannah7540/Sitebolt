"use client";

import Link from "next/link";
import { ArrowRight, Building2, QrCode, Tent } from "lucide-react";
import AnimatedPriceTag from "@/components/marketing/AnimatedPriceTag";
import MarketingChrome from "@/components/marketing/MarketingChrome";
import TechAmbientBackdrop from "@/components/marketing/TechAmbientBackdrop";
import {
  marketingBodyClass,
  marketingGlassCardClass,
  marketingHeadingClass,
  marketingMutedClass,
  marketingPrimaryButtonClass,
  marketingSectionAltClass,
} from "@/components/marketing/marketing-theme";

export default function MarketingHomePage() {
  return (
    <MarketingChrome>
      <main>
        <TechAmbientBackdrop>
          <section className="relative">
            <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 md:grid-cols-[1.15fr_0.85fr] md:items-center md:py-20 lg:py-24">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#38BDF8]">
                  Site-Bolt
                </p>
                <h1
                  className={`mt-4 max-w-xl text-4xl leading-[1.08] sm:text-5xl ${marketingHeadingClass}`}
                >
                  Built for the Site. Priced for the Real World.
                </h1>
                <p className={`mt-5 max-w-xl text-lg font-semibold text-[#FB923C]`}>
                  Custom-built software without the custom-built price tag.
                </p>
                <p className={`mt-5 max-w-xl text-base sm:text-lg ${marketingBodyClass}`}>
                  Site-Bolt is practical, purpose-built operations software for real
                  construction, civil, and remote site teams — workforce, compliance,
                  timesheets, camp operations, and owner-builder gate sign-in.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/platform" className={marketingPrimaryButtonClass}>
                    Explore the Platform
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

              <AnimatedPriceTag />
            </div>
          </section>
        </TechAmbientBackdrop>

        <section className={marketingSectionAltClass}>
          <div className="mx-auto max-w-6xl">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#38BDF8]">
              What we offer
            </p>
            <h2 className={`mt-3 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              Clear ways Site-Bolt works for your operation
            </h2>
            <p className={`mt-3 max-w-2xl text-base ${marketingBodyClass}`}>
              Pick the path that fits — or combine them. Each page goes deep without burying the
              homepage in feature walls.
            </p>

            <div className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <Link
                href="/platform"
                className={`${marketingGlassCardClass} group flex flex-col outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]`}
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#F97316]/15 text-[#F97316]">
                  <Building2 className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-xl font-bold text-[#F8FAFC]">
                  Site-Bolt Core Platform
                </h3>
                <p className={`mt-3 flex-1 text-sm ${marketingBodyClass}`}>
                  Workforce management, calendars, leave, timesheets, SWMS, plant QR, and site
                  compliance — the day-to-day operating system for field teams.
                </p>
                <span className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#FB923C] transition group-hover:gap-3">
                  View platform
                  <ArrowRight className="h-4 w-4" />
                </span>
              </Link>

              <Link
                href="/camp-management"
                className={`${marketingGlassCardClass} group flex flex-col outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]`}
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#38BDF8]/15 text-[#38BDF8]">
                  <Tent className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-xl font-bold text-[#F8FAFC]">
                  Dedicated Camp Management Suite
                </h3>
                <p className={`mt-3 flex-1 text-sm ${marketingBodyClass}`}>
                  Remote accommodation, room and wing allocation, swing rosters, check-in/out,
                  housekeeping visibility — tied into the Site-Bolt worker database.
                </p>
                <span className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#38BDF8] transition group-hover:gap-3">
                  View camp suite
                  <ArrowRight className="h-4 w-4" />
                </span>
              </Link>

              <Link
                href="/owner-builder-gate"
                className={`${marketingGlassCardClass} group flex flex-col outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] md:col-span-2 xl:col-span-1`}
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#F97316]/15 text-[#F97316]">
                  <QrCode className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-xl font-bold text-[#F8FAFC]">
                  Owner-Builder QR Site Sign-In
                </h3>
                <p className={`mt-3 flex-1 text-sm ${marketingBodyClass}`}>
                  Simple, NSW WHS-compliant QR gate sign-in, White Card &amp; SWMS collection for
                  owner-builders—no bloated enterprise software required.
                </p>
                <span className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#FB923C] transition group-hover:gap-3">
                  Learn More
                  <ArrowRight className="h-4 w-4" />
                </span>
              </Link>
            </div>
          </div>
        </section>

        <section className="border-t border-[rgba(148,163,184,0.16)] bg-[#0F172A] px-4 py-14">
          <div className="mx-auto flex max-w-6xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className={`text-2xl ${marketingHeadingClass}`}>
                Need something tailored? Let&apos;s talk.
              </h2>
              <p className={`mt-2 max-w-xl text-sm ${marketingMutedClass}`}>
                Tell us about your sites, camps, owner-builder gate, or custom workflow —
                we&apos;ll map the right Site-Bolt fit.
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
