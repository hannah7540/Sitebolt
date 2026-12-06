import GateCheckInOut from "@/components/owner-builder/GateCheckInOut";
import { OB_DEFAULT_SITE_SLUG } from "@/lib/owner-builder/types";

export default async function OwnerBuilderGatePage({
  params,
}: {
  params: Promise<{ siteSlug: string }>;
}) {
  const { siteSlug: raw } = await params;
  const siteSlug = decodeURIComponent(raw || OB_DEFAULT_SITE_SLUG).trim() || OB_DEFAULT_SITE_SLUG;

  return <GateCheckInOut siteSlug={siteSlug} />;
}
