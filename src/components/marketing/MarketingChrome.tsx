"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import SiteFooter from "@/components/layout/SiteFooter";
import SiteBoltMark from "@/components/marketing/SiteBoltMark";
import {
  marketingBrandMarkClass,
  marketingBrandSubClass,
  marketingGhostButtonClass,
  marketingHeaderClass,
  marketingNavLinkClass,
  marketingPageClass,
  marketingPrimaryButtonClass,
} from "@/components/marketing/marketing-theme";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/platform", label: "Site Platform" },
  { href: "/camp-management", label: "Camp Management" },
  { href: "/owner-builder-gate", label: "Owner-Builder Gate" },
  { href: "/contact", label: "Contact" },
] as const;

function isActivePath(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function MarketingChrome({
  children,
  activeHref,
}: {
  children: ReactNode;
  /** Optional override when the route alias differs (e.g. /modules/camp-management). */
  activeHref?: string;
}) {
  const pathname = usePathname() || "/";
  const [mobileOpen, setMobileOpen] = useState(false);
  const current = activeHref ?? pathname;

  return (
    <div className={marketingPageClass}>
      <header className={marketingHeaderClass}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Link
            href="/"
            className="flex items-center gap-3"
            onClick={() => setMobileOpen(false)}
          >
            <SiteBoltMark />
            <div>
              <p className={marketingBrandMarkClass}>Site-Bolt</p>
              <p className={marketingBrandSubClass}>Site Management Software</p>
            </div>
          </Link>

          <nav className="hidden items-center gap-4 xl:gap-5 lg:flex">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  marketingNavLinkClass,
                  isActivePath(current, item.href) && "text-[#38BDF8]"
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Link
              href="/login"
              className={`${marketingGhostButtonClass} !px-3 !py-2 hidden sm:inline-flex`}
            >
              Login
            </Link>
            <Link
              href="/contact"
              className={`${marketingPrimaryButtonClass} !px-3 !py-2 hidden sm:inline-flex`}
            >
              Enquire
            </Link>
            <button
              type="button"
              className="inline-flex rounded-lg border border-[rgba(148,163,184,0.28)] p-2 text-[#CBD5E1] lg:hidden"
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((open) => !open)}
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileOpen ? (
          <div className="border-t border-[rgba(148,163,184,0.16)] bg-[#0F172A]/95 px-4 py-4 backdrop-blur-md lg:hidden">
            <div className="mx-auto flex max-w-6xl flex-col gap-1">
              {NAV_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "rounded-lg px-3 py-2 text-sm font-semibold text-[#CBD5E1] hover:bg-[#1E293B] hover:text-[#38BDF8]",
                    isActivePath(current, item.href) && "bg-[#1E293B] text-[#38BDF8]"
                  )}
                >
                  {item.label}
                </Link>
              ))}
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg px-3 py-2 text-sm font-semibold text-[#CBD5E1] hover:bg-[#1E293B] hover:text-[#38BDF8]"
              >
                Login / Portal
              </Link>
              <Link
                href="/contact"
                onClick={() => setMobileOpen(false)}
                className="mt-1 rounded-lg bg-[#F97316] px-3 py-2 text-center text-sm font-semibold text-white hover:bg-[#EA580C]"
              >
                Enquire
              </Link>
            </div>
          </div>
        ) : null}
      </header>

      {children}

      <SiteFooter variant="dark" />
    </div>
  );
}
