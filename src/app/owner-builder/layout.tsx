import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * Isolated Owner-Builder shell — never mounts BrandingRoot / admin sidebar.
 * Intentionally separate from Site-Bolt marketing and worker/admin portals.
 * Direct-link only: never index login, admin, or gate routes.
 */
export const metadata: Metadata = {
  title: "Owner-Builder Gate",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function OwnerBuilderLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 antialiased">
      {children}
    </div>
  );
}
