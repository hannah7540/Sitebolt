import { redirect } from "next/navigation";

/** Legacy marketing URL — platform details now live at /platform. */
export default function MarketingPage() {
  redirect("/platform");
}
