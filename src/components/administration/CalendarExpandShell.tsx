"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Above sidebar (z-50) / header; below calendar child modals (z-[12000]+). */
export const CALENDAR_EXPAND_BACKDROP_Z = "z-[9998]";
export const CALENDAR_EXPAND_DIALOG_Z = "z-[9999]";

interface CalendarExpandShellProps {
  title: ReactNode;
  subtitle?: ReactNode;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Toolbar actions shown beside Expand (e.g. Bulk Leave). */
  toolbar?: ReactNode;
  /** Filters / controls rendered below the title row. */
  filters?: ReactNode;
  children: ReactNode;
  className?: string;
}

function ExpandChrome({
  title,
  subtitle,
  expanded,
  onExpandedChange,
  toolbar,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  toolbar?: ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        {typeof title === "string" ? (
          <h1 className="text-3xl font-bold text-slate-900">{title}</h1>
        ) : (
          title
        )}
        {subtitle ? (
          typeof subtitle === "string" ? (
            <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
          ) : (
            subtitle
          )
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {toolbar}
        {!expanded ? (
          <button
            type="button"
            onClick={() => onExpandedChange(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
            aria-label="Expand calendar to full screen"
          >
            <Maximize2 className="h-4 w-4" />
            Expand Calendar
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onExpandedChange(false)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
            aria-label="Exit full screen"
          >
            <Minimize2 className="h-4 w-4" />
            Exit Full Screen
          </button>
        )}
        {expanded ? (
          <button
            type="button"
            onClick={() => onExpandedChange(false)}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-red-600 text-white shadow-md hover:bg-red-500"
            aria-label="Close expanded calendar"
          >
            <X className="h-5 w-5" strokeWidth={2.5} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default function CalendarExpandShell({
  title,
  subtitle,
  expanded,
  onExpandedChange,
  toolbar,
  filters,
  children,
  className,
}: CalendarExpandShellProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!expanded) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onExpandedChange(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [expanded, onExpandedChange]);

  const inlineChrome = (
    <div className={cn("space-y-6", className)}>
      <ExpandChrome
        title={title}
        subtitle={subtitle}
        expanded={false}
        onExpandedChange={onExpandedChange}
        toolbar={toolbar}
      />
      {filters ? <div className="shrink-0">{filters}</div> : null}
      <div>{children}</div>
    </div>
  );

  if (!expanded) {
    return inlineChrome;
  }

  if (!mounted) {
    // Avoid SSR/hydration mismatch; keep inline layout until portal can mount.
    return inlineChrome;
  }

  return createPortal(
    <>
      <button
        type="button"
        aria-label="Close expanded calendar"
        className={cn("fixed inset-0 bg-slate-900/50", CALENDAR_EXPAND_BACKDROP_Z)}
        onClick={() => onExpandedChange(false)}
      />
      <div
        className={cn(
          "fixed inset-0 m-auto flex h-[min(96vh,100dvh)] w-[min(98vw,100%)] max-w-[98vw] flex-col gap-4 overflow-hidden rounded-xl bg-white p-4 shadow-2xl sm:p-6",
          CALENDAR_EXPAND_DIALOG_Z,
          className
        )}
        role="dialog"
        aria-modal="true"
        aria-label="Expanded calendar"
      >
        <ExpandChrome
          title={title}
          subtitle={subtitle}
          expanded
          onExpandedChange={onExpandedChange}
          toolbar={toolbar}
        />
        {filters ? <div className="shrink-0">{filters}</div> : null}
        {/*
          Bounded flex child so the calendar grid owns overflow-x/y.
          Do NOT use overflow-auto here — that steals/hides the bottom scrollbar.
        */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </div>
      </div>
    </>,
    document.body
  );
}
