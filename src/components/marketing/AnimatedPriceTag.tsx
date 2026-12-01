"use client";

/**
 * Lightweight CSS-only price-tag motion for the marketing hero.
 * Animations live in globals.css (.marketing-price-tag*).
 */
export default function AnimatedPriceTag() {
  return (
    <div className="marketing-price-tag-stage relative mx-auto flex w-full max-w-sm items-center justify-center py-4">
      <div aria-hidden className="marketing-price-tag-string" />
      <div
        className="marketing-price-tag"
        role="img"
        aria-label="Custom-built software without the custom-built price tag"
      >
        <span className="marketing-price-tag-hole" />
        <div className="marketing-price-tag-shimmer" />
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#9A3412]/80">
          Price tag
        </p>
        <p className="marketing-price-tag-old mt-2 text-sm font-semibold text-[#7C2D12]/70">
          Custom Dev $$$$$
        </p>
        <p className="mt-3 text-lg font-extrabold tracking-tight text-[#0B1120] sm:text-xl">
          Site-Bolt Value
        </p>
        <p className="mt-1 text-xs font-semibold text-[#9A3412]">
          Without the custom-built price tag
        </p>
      </div>
    </div>
  );
}
