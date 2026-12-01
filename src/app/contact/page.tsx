import { Suspense } from "react";
import type { Metadata } from "next";
import MarketingChrome from "@/components/marketing/MarketingChrome";
import MarketingContactForm from "@/components/marketing/MarketingContactForm";
import TechAmbientBackdrop from "@/components/marketing/TechAmbientBackdrop";
import {
  marketingBodyClass,
  marketingHeadingClass,
  marketingMutedClass,
} from "@/components/marketing/marketing-theme";

export const metadata: Metadata = {
  title: "Contact / Enquire | Site-Bolt",
  description:
    "Enquire about Site-Bolt Core Platform, Camp Management Suite, or a tailored custom build.",
};

export default function ContactPage() {
  return (
    <MarketingChrome>
      <main>
        <TechAmbientBackdrop>
          <section className="relative">
            <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 md:grid-cols-[0.9fr_1.1fr] md:items-start md:py-20">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#38BDF8]">
                  Contact
                </p>
                <h1 className={`mt-4 text-4xl leading-tight sm:text-5xl ${marketingHeadingClass}`}>
                  Tell us what you need on site.
                </h1>
                <p className={`mt-5 text-base sm:text-lg ${marketingBodyClass}`}>
                  Platform, camp suite, full stack, or a custom workflow — send a brief and the
                  Site-Bolt team will follow up.
                </p>
                <p className={`mt-4 text-sm ${marketingMutedClass}`}>
                  Prefer email?{" "}
                  <a
                    href="mailto:hannah@site-bolt.com.au"
                    className="font-semibold text-[#FB923C] hover:text-[#FDBA74]"
                  >
                    hannah@site-bolt.com.au
                  </a>
                </p>
              </div>
              <Suspense
                fallback={
                  <div className="min-h-[420px] rounded-2xl border border-[rgba(148,163,184,0.16)] bg-[#1E293B]/40" />
                }
              >
                <MarketingContactForm />
              </Suspense>
            </div>
          </section>
        </TechAmbientBackdrop>
      </main>
    </MarketingChrome>
  );
}
