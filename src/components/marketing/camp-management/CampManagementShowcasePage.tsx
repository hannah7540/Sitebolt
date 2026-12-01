"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import CampMapPreview from "@/components/marketing/camp-management/CampMapPreview";
import CampRoleExplorer from "@/components/marketing/camp-management/CampRoleExplorer";
import CustomBuildModal from "@/components/marketing/CustomBuildModal";
import MarketingChrome from "@/components/marketing/MarketingChrome";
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
import TechAmbientBackdrop from "@/components/marketing/TechAmbientBackdrop";

const WORKFLOW_STEPS = [
  { step: "01", title: "Room Request & Approval" },
  { step: "02", title: "Auto Email & SMS Invite" },
  { step: "03", title: "Pre-Arrival Mobile Check-In" },
  { step: "04", title: "Live Gatehouse, Kitchen & Cleaners Sync" },
  { step: "05", title: "One-Click Progress Claims" },
] as const;

const CUSTOMISATION_POINTS = [
  "Custom workflows tailored to your exact site operations — not rigid off-the-shelf modules",
  "No per-module lock-in: extend Site-Bolt around how your teams already work",
  "Runs on the PCs, iPads, and phones you already have on site",
  "Continuous updates as your project scales from 50–500+ rooms — built for unlimited scale",
] as const;

const CAMP_CAPABILITIES = [
  {
    title: "Remote workforce accommodation",
    body: "Operate modular camps and village-style housing with live occupancy visibility.",
  },
  {
    title: "Room & wing allocation",
    body: "Assign pods, wings, and beds against bookings without spreadsheet chaos.",
  },
  {
    title: "Roster / swing scheduling",
    body: "Align swing crews with bed nights so arrivals and departures stay predictable.",
  },
  {
    title: "Check-in / check-out tracking",
    body: "Mobile pre-arrival check-in plus gatehouse confirmation when workers hit site.",
  },
  {
    title: "Maintenance & housekeeping",
    body: "Give cleaners and maintainers a live view of vacated rooms and service status.",
  },
  {
    title: "Worker database integration",
    body: "Camp stays connect to Site-Bolt’s worker records — one identity across site and camp.",
  },
] as const;

export default function CampManagementShowcasePage() {
  const [customBuildOpen, setCustomBuildOpen] = useState(false);

  const scrollToPreview = () => {
    document.getElementById("interactive-preview")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  return (
    <MarketingChrome activeHref="/camp-management">
      <main>
        <TechAmbientBackdrop>
          <section className="relative">
            <div className="mx-auto max-w-6xl px-4 py-16 md:py-24">
              <p className={marketingBadgeClass}>
                Dedicated Camp Management Suite{" "}
                <span className="mx-2 text-[#38BDF8]/50">//</span> Built To Fit Your Site
              </p>
              <h1
                className={`mt-5 max-w-4xl text-4xl leading-tight sm:text-5xl ${marketingHeadingClass}`}
              >
                Workforce Camp &amp; Accommodation Management
              </h1>
              <p className={`mt-5 max-w-3xl text-base sm:text-lg ${marketingBodyClass}`}>
                From 50–500+ modular rooms — built for unlimited scale — see how Site-Bolt runs
                remote accommodation, room allocations, swing rosters, check-in/out, housekeeping,
                and progress claims in one live system tied to your worker database.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link
                  href="/contact?interest=camp"
                  className={marketingPrimaryButtonClass}
                >
                  Book a Live Demo
                </Link>
                <button
                  type="button"
                  onClick={scrollToPreview}
                  className={marketingGhostButtonClass}
                >
                  Explore Interactive Preview
                  <ChevronDown className="h-4 w-4" />
                </button>
              </div>
              <p className={`mt-6 max-w-2xl text-sm ${marketingMutedClass}`}>
                A live example of how deeply Site-Bolt can be tailored to fit a client&apos;s exact
                site operations — bespoke workflows built around how their teams actually work.
              </p>
            </div>
          </section>
        </TechAmbientBackdrop>

        <section className={marketingSectionClass}>
          <div className="mx-auto max-w-6xl">
            <p className={marketingOrangeBadgeClass}>Suite Capabilities</p>
            <h2 className={`mt-4 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              Everything remote camps need — connected to Site-Bolt
            </h2>
            <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {CAMP_CAPABILITIES.map((item) => (
                <article key={item.title} className={marketingGlassCardClass}>
                  <h3 className="font-bold text-[#F8FAFC]">{item.title}</h3>
                  <p className={`mt-2 text-sm ${marketingBodyClass}`}>{item.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="interactive-preview" className={marketingSectionAltClass}>
          <div className="mx-auto max-w-6xl">
            <p className={marketingOrangeBadgeClass}>Interactive Preview</p>
            <h2 className={`mt-4 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              Modular camp grid — coded, clickable, fictional
            </h2>
            <p className={`mt-3 max-w-3xl text-base ${marketingBodyClass}`}>
              Explore a schematic site map with colour-coded pods. Production systems are mapped
              to your real numbering and zone layout.
            </p>
            <div className="mt-8">
              <CampMapPreview />
            </div>
          </div>
        </section>

        <section className={marketingSectionClass}>
          <div className="mx-auto max-w-6xl">
            <p className={marketingBadgeClass}>Role Portals</p>
            <h2 className={`mt-4 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              Six roles. One connected camp system.
            </h2>
            <p className={`mt-3 max-w-3xl text-base ${marketingBodyClass}`}>
              Switch between Camp Manager, On-Site Admin, Residents, Gatehouse, Kitchen, and
              Housekeeping to see how each portal is shaped for the work they do.
            </p>
            <div className="mt-8">
              <CampRoleExplorer />
            </div>
          </div>
        </section>

        <section className={marketingSectionAltClass}>
          <div className="mx-auto max-w-6xl">
            <p className={marketingOrangeBadgeClass}>End-to-End Workflow</p>
            <h2 className={`mt-4 text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              From room request to progress claim
            </h2>
            <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {WORKFLOW_STEPS.map((item, index) => (
                <div key={item.step} className="relative">
                  <article className={`h-full ${marketingGlassCardClass} p-4`}>
                    <p className="text-[11px] font-extrabold tracking-[0.16em] text-[#F97316]">
                      {item.step}
                    </p>
                    <p className="mt-2 text-sm font-bold leading-snug text-[#F8FAFC]">
                      {item.title}
                    </p>
                  </article>
                  {index < WORKFLOW_STEPS.length - 1 ? (
                    <ArrowRight
                      className="pointer-events-none absolute -right-2 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-[#38BDF8] lg:block"
                      aria-hidden
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className={`relative overflow-hidden ${marketingSectionClass}`}>
          <div
            aria-hidden
            className="pointer-events-none absolute right-0 top-0 h-72 w-72 rounded-full bg-[#F97316]/12 blur-[100px]"
          />
          <div className="relative mx-auto max-w-6xl">
            <p className={marketingBadgeClass}>Built Around Your Business</p>
            <h2 className={`mt-4 max-w-3xl text-3xl sm:text-4xl ${marketingHeadingClass}`}>
              Not rigid software. Workflows shaped to your site.
            </h2>
            <p className={`mt-4 max-w-3xl text-base ${marketingBodyClass}`}>
              This camp module is a showcase of Site-Bolt&apos;s customisation depth — proof that
              we engineer around how your crews, contractors, and support teams actually operate.
            </p>
            <ul className="mt-8 grid gap-3 md:grid-cols-2">
              {CUSTOMISATION_POINTS.map((point) => (
                <li
                  key={point}
                  className={`flex items-start gap-2 text-sm text-[#CBD5E1] ${marketingGlassCardClass} p-4`}
                >
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#F97316]" />
                  {point}
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/contact?interest=custom"
                className={marketingPrimaryButtonClass}
              >
                Request a Custom Build
              </Link>
              <Link href="/contact?interest=camp" className={marketingGhostButtonClass}>
                Book a Demo
              </Link>
              <button
                type="button"
                onClick={() => setCustomBuildOpen(true)}
                className={marketingGhostButtonClass}
              >
                Open custom brief
              </button>
            </div>
          </div>
        </section>
      </main>

      {customBuildOpen ? (
        <CustomBuildModal onClose={() => setCustomBuildOpen(false)} />
      ) : null}
    </MarketingChrome>
  );
}
