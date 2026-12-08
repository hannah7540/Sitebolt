"use client";

/**
 * Lightweight CSS-driven UI mockups for the marketing homepage.
 * Motion classes live in globals.css and respect prefers-reduced-motion.
 */

export function HeroGateMockup() {
  return (
    <div
      className="marketing-hero-phone relative mx-auto w-full max-w-[280px]"
      role="img"
      aria-label="Animated preview of QR gate sign-in and live on-site headcount"
    >
      <div className="rounded-[2rem] border border-[rgba(148,163,184,0.35)] bg-[#0B1120] p-3 shadow-[0_24px_60px_rgba(15,23,42,0.55)]">
        <div className="overflow-hidden rounded-[1.4rem] border border-[rgba(148,163,184,0.2)] bg-[#131C31]">
          <div className="flex items-center justify-between border-b border-[rgba(148,163,184,0.16)] px-4 py-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#F97316]">
              Gate
            </p>
            <span className="marketing-hero-signed inline-flex items-center rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
              Signed In
            </span>
          </div>
          <div className="relative flex flex-col items-center gap-4 px-4 py-6">
            <div className="marketing-hero-qr relative h-28 w-28 rounded-xl border border-[rgba(148,163,184,0.28)] bg-[#0F172A] p-3">
              <div className="grid h-full w-full grid-cols-4 grid-rows-4 gap-1">
                {Array.from({ length: 16 }).map((_, index) => (
                  <span
                    key={index}
                    className={`rounded-[2px] ${
                      [0, 1, 2, 4, 8, 12, 13, 14, 3, 7, 11, 15, 5, 10].includes(index)
                        ? "bg-[#F8FAFC]"
                        : "bg-transparent"
                    }`}
                  />
                ))}
              </div>
              <span className="marketing-hero-scan absolute inset-x-2 top-2 h-0.5 rounded-full bg-[#F97316]" />
              <span className="marketing-hero-pulse absolute inset-0 rounded-xl" />
            </div>
            <div className="w-full rounded-xl border border-[rgba(148,163,184,0.18)] bg-[#1E293B]/70 px-3 py-3 text-center">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#94A3B8]">
                On site now
              </p>
              <p className="marketing-hero-counter mt-1 text-3xl font-extrabold text-[#F8FAFC]">
                12
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DocketsSignatureMockup() {
  return (
    <div
      className="marketing-docket-card rounded-xl border border-[rgba(148,163,184,0.2)] bg-[#0F172A] p-3"
      role="img"
      aria-label="Animated day docket client signature on glass"
    >
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#F97316]">
          Day docket
        </p>
        <span className="marketing-docket-badge rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
          Signed &amp; Sent to Office
        </span>
      </div>
      <p className="mt-2 text-xs font-semibold text-[#F8FAFC]">Client sign-on-glass</p>
      <div className="mt-3 rounded-lg border border-dashed border-[rgba(148,163,184,0.35)] bg-white px-2 py-3">
        <svg
          viewBox="0 0 220 56"
          className="marketing-docket-signature h-12 w-full"
          aria-hidden
        >
          <path
            d="M8 34 C 28 8, 42 48, 58 28 S 88 10, 104 30 S 136 52, 158 24 S 190 12, 210 30"
            fill="none"
            stroke="#0F172A"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}

export function OwnerBuilderZipMockup() {
  return (
    <div
      className="marketing-ob-card rounded-xl border border-[rgba(148,163,184,0.2)] bg-[#0F172A] p-3"
      role="img"
      aria-label="Animated owner-builder QR scan and ZIP export preview"
    >
      <div className="flex items-center gap-3">
        <div className="marketing-ob-qr relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[rgba(148,163,184,0.28)] bg-[#131C31] p-1.5">
          <div className="grid h-full w-full grid-cols-3 grid-rows-3 gap-0.5">
            {Array.from({ length: 9 }).map((_, index) => (
              <span
                key={index}
                className={`rounded-[1px] ${
                  [0, 1, 2, 3, 5, 6, 7, 8].includes(index) ? "bg-[#F8FAFC]" : "bg-transparent"
                }`}
              />
            ))}
          </div>
          <span className="marketing-ob-scan absolute inset-x-1 top-1 h-0.5 rounded-full bg-[#F97316]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap gap-1.5">
            <span className="marketing-ob-icon rounded bg-[#F97316]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#FB923C]">
              White Card
            </span>
            <span className="marketing-ob-icon marketing-ob-icon-delay rounded bg-sky-400/15 px-1.5 py-0.5 text-[9px] font-bold text-[#38BDF8]">
              SWMS
            </span>
          </div>
          <span className="marketing-ob-zip mt-2 inline-flex rounded-full bg-[#F97316]/15 px-2 py-0.5 text-[10px] font-bold text-[#FB923C]">
            Download .ZIP
          </span>
        </div>
      </div>
    </div>
  );
}
