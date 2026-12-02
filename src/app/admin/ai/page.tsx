import { redirect } from "next/navigation";

/** Site-Bolt AI UI is disabled; keep the route to avoid dead bookmarks/404s. */
export default function AdminAiChatRoute() {
  redirect("/admin");
}
