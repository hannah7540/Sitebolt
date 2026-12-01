import { Suspense } from "react";
import type { Metadata } from "next";
import MarketingLandingPage from "@/components/marketing/MarketingLandingPage";

export const metadata: Metadata = {
  title: "Site-Bolt Core Platform — Field Operations Software",
  description:
    "Workforce management, calendars, leave, timesheets, SWMS, plant QR, and site compliance — Site-Bolt’s core platform for construction and field teams.",
};

export default function PlatformPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0B1120]" />}>
      <MarketingLandingPage />
    </Suspense>
  );
}
