import { redirect } from "next/navigation";
import OwnerBuilderAdmin from "@/components/owner-builder/OwnerBuilderAdmin";
import { readObSession } from "@/lib/owner-builder/session";

export default async function OwnerBuilderAdminPage() {
  // Read-only in this Server Component. Cookie writes belong in Server Actions
  // (calling cookies().set here crashes Next.js with a 500).
  const session = await readObSession();
  if (!session) {
    redirect("/owner-builder/login");
  }

  return <OwnerBuilderAdmin />;
}
