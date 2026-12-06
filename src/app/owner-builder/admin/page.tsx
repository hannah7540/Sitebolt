import { redirect } from "next/navigation";
import OwnerBuilderAdmin from "@/components/owner-builder/OwnerBuilderAdmin";
import { readObSession, writeObSession } from "@/lib/owner-builder/session";

export default async function OwnerBuilderAdminPage() {
  const session = await readObSession();
  if (!session) {
    redirect("/owner-builder/login");
  }

  // Re-issue cookie on path `/` so `/api/owner-builder/*` receives it
  // (fixes legacy path=/owner-builder sessions that caused "Not authenticated").
  await writeObSession(session);

  return <OwnerBuilderAdmin />;
}
