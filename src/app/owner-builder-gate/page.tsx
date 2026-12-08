import type { Metadata } from "next";
import OwnerBuilderGateMarketingPage from "@/components/marketing/OwnerBuilderGateMarketingPage";

export const metadata: Metadata = {
  title: "Owner-Builder QR Site Sign-In | Site-Bolt",
  description:
    "Simple, NSW WHS-compliant QR gate sign-in, White Card & SWMS collection for Australian owner-builders—no bloated enterprise software required.",
};

export default function OwnerBuilderGateMarketingRoute() {
  return <OwnerBuilderGateMarketingPage />;
}
