import { redirect } from "next/navigation";
import OwnerBuilderAdmin from "@/components/owner-builder/OwnerBuilderAdmin";
import { readObSession } from "@/lib/owner-builder/session";

export default async function OwnerBuilderAdminPage() {
  const session = await readObSession();
  if (!session) {
    redirect("/owner-builder/login");
  }

  return <OwnerBuilderAdmin />;
}
