import type { Metadata } from "next";
import CampManagementShowcasePage from "@/components/marketing/camp-management/CampManagementShowcasePage";

export const metadata: Metadata = {
  title: "Camp Management Suite | Site-Bolt",
  description:
    "Remote workforce accommodation, room allocation, swing rosters, check-in/out, housekeeping, and worker database integration — Site-Bolt Camp Management Suite.",
};

export default function CampManagementPage() {
  return <CampManagementShowcasePage />;
}
