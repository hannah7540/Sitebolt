"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight, Loader2, Users } from "lucide-react";
import type { Worker, WorkerVoc } from "@/lib/supabase";
import {
  CALENDAR_DAY_COLUMN_WIDTH,
  CALENDAR_WEEK_EXTEND,
  CALENDAR_WORKER_COLUMN_WIDTH,
  formatCalendarHeaderMonthYear,
  formatCalendarHeaderWeekdayDate,
  formatCalendarScrollRange,
  formatWeekRange,
  getWeekDaysContaining,
  startOfWeekMonday,
  type CalendarDay,
} from "@/lib/scheduler-utils";
import { getWorkerTicketStatus } from "@/lib/worker-compliance";
import { cn } from "@/lib/utils";

const SCROLL_EDGE_THRESHOLD = CALENDAR_DAY_COLUMN_WIDTH * 7;
const SCROLL_EXTEND_DAYS = CALENDAR_WEEK_EXTEND * 7;

export interface HorizontalWorkerCalendarGridProps {
  calendarDays: CalendarDay[];
  calendarRangeStart: Date;
  calendarRangeEnd: Date;
  loading?: boolean;
  visibleWorkers: Worker[];
  selectedWorkerId: string;
  onSelectWorker: (workerId: string) => void;
  vocsByWorker: Record<string, WorkerVoc[]>;
  renderDayCell: (
    worker: Worker,
    day: CalendarDay,
    weekDays: CalendarDay[]
  ) => ReactNode;
  /** When set, the whole date tile is clickable (e.g. direct admin leave). */
  onDayCellClick?: (worker: Worker, day: CalendarDay) => void;
  onRangeExtendPast?: () => void;
  onRangeExtendFuture?: () => void;
  scrollAdjustRef?: React.MutableRefObject<number>;
  onFocusedWeekChange?: (weekStart: Date) => void;
  renderWorkerHeaderExtra?: (worker: Worker) => ReactNode;
  /** Override vertical scroll max-height (e.g. expanded calendar). */
  scrollMaxHeightClass?: string;
}

function WorkerComplianceDot({
  worker,
  vocs,
}: {
  worker: Worker;
  vocs: WorkerVoc[];
}) {
  const ticket = getWorkerTicketStatus(worker, vocs);
  const colors = {
    valid: "bg-emerald-500",
    expires_soon: "bg-amber-500",
    expired: "bg-red-500",
    unknown: "bg-slate-400",
  };
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
      <span className={cn("h-2 w-2 rounded-full", colors[ticket])} />
    </span>
  );
}

export default function HorizontalWorkerCalendarGrid({
  calendarDays,
  calendarRangeStart,
  calendarRangeEnd,
  loading = false,
  visibleWorkers,
  selectedWorkerId,
  onSelectWorker,
  vocsByWorker,
  renderDayCell,
  onDayCellClick,
  onRangeExtendPast,
  onRangeExtendFuture,
  scrollAdjustRef,
  onFocusedWeekChange,
  renderWorkerHeaderExtra,
  scrollMaxHeightClass = "max-h-[70vh]",
}: HorizontalWorkerCalendarGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasScrolledToToday = useRef(false);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [maxScroll, setMaxScroll] = useState(0);
  const [focusedWeekStart, setFocusedWeekStart] = useState(() =>
    startOfWeekMonday(new Date())
  );

  const gridWidth =
    CALENDAR_WORKER_COLUMN_WIDTH + calendarDays.length * CALENDAR_DAY_COLUMN_WIDTH;

  const updateScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrollLeft(el.scrollLeft);
    setMaxScroll(Math.max(0, el.scrollWidth - el.clientWidth));
  }, []);

  const updateFocusedWeekFromScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || calendarDays.length === 0) return;

    const dayIndex = Math.min(
      calendarDays.length - 1,
      Math.floor(el.scrollLeft / CALENDAR_DAY_COLUMN_WIDTH)
    );
    const day = calendarDays[dayIndex];
    if (!day) return;

    const weekStart = startOfWeekMonday(day.date);
    setFocusedWeekStart(weekStart);
    onFocusedWeekChange?.(weekStart);
  }, [calendarDays, onFocusedWeekChange]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    updateScrollMetrics();
    updateFocusedWeekFromScroll();

    if (el.scrollLeft < SCROLL_EDGE_THRESHOLD) {
      onRangeExtendPast?.();
    }
    if (el.scrollLeft + el.clientWidth > el.scrollWidth - SCROLL_EDGE_THRESHOLD) {
      onRangeExtendFuture?.();
    }
  }, [
    onRangeExtendFuture,
    onRangeExtendPast,
    updateFocusedWeekFromScroll,
    updateScrollMetrics,
  ]);

  useLayoutEffect(() => {
    const adjust = scrollAdjustRef?.current ?? 0;
    if (!adjust || !scrollRef.current) return;

    scrollRef.current.scrollLeft += adjust;
    scrollAdjustRef!.current = 0;
    updateScrollMetrics();
    updateFocusedWeekFromScroll();
  }, [calendarDays.length, scrollAdjustRef, updateFocusedWeekFromScroll, updateScrollMetrics]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || hasScrolledToToday.current || calendarDays.length === 0) return;

    const todayIndex = calendarDays.findIndex((day) => day.isToday);
    if (todayIndex >= 0) {
      el.scrollLeft = Math.max(
        0,
        todayIndex * CALENDAR_DAY_COLUMN_WIDTH -
          el.clientWidth / 2 +
          CALENDAR_DAY_COLUMN_WIDTH / 2
      );
      hasScrolledToToday.current = true;
      updateScrollMetrics();
      updateFocusedWeekFromScroll();
    }
  }, [calendarDays, updateFocusedWeekFromScroll, updateScrollMetrics]);

  useEffect(() => {
    updateScrollMetrics();
    window.addEventListener("resize", updateScrollMetrics);
    return () => window.removeEventListener("resize", updateScrollMetrics);
  }, [calendarDays.length, updateScrollMetrics]);

  const scrollByWeek = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction * 7 * CALENDAR_DAY_COLUMN_WIDTH,
      behavior: "smooth",
    });
  };

  const scrollToToday = () => {
    const el = scrollRef.current;
    if (!el) return;

    const todayIndex = calendarDays.findIndex((day) => day.isToday);
    if (todayIndex < 0) return;

    el.scrollTo({
      left: Math.max(
        0,
        todayIndex * CALENDAR_DAY_COLUMN_WIDTH -
          el.clientWidth / 2 +
          CALENDAR_DAY_COLUMN_WIDTH / 2
      ),
      behavior: "smooth",
    });
  };

  const handleSliderChange = (value: number) => {
    const el = scrollRef.current;
    if (!el || maxScroll <= 0) return;
    el.scrollLeft = (value / 100) * maxScroll;
  };

  const scrollPercent = maxScroll > 0 ? (scrollLeft / maxScroll) * 100 : 0;

  const fillHeight =
    /\bh-full\b/.test(scrollMaxHeightClass) ||
    /\bmin-h-0\b/.test(scrollMaxHeightClass) ||
    /\bflex-1\b/.test(scrollMaxHeightClass);

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm",
        fillHeight && "flex h-full min-h-0 flex-col"
      )}
    >
      {loading ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-4 py-2 text-xs text-slate-500">
          <Loader2 className="h-3 w-3 animate-spin" /> Loading schedules…
        </div>
      ) : null}

      <div
        ref={scrollRef}
        className={cn(
          "calendar-scroll-x overflow-y-auto",
          fillHeight ? "min-h-0 flex-1" : null,
          scrollMaxHeightClass
        )}
        onScroll={handleScroll}
      >
        <div style={{ minWidth: gridWidth }}>
          <div className="sticky top-0 z-10 flex border-b border-slate-200 bg-slate-50">
            <div
              className="sticky left-0 z-20 flex shrink-0 items-center gap-2 border-r border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]"
              style={{ width: CALENDAR_WORKER_COLUMN_WIDTH }}
            >
              <Users className="h-4 w-4" /> Workers
            </div>

            {calendarDays.map((day, index) => {
              const isWeekStart = index % 7 === 0;

              return (
                <div
                  key={day.iso}
                  className={cn(
                    "shrink-0 border-r border-slate-200 px-1 py-1 text-center last:border-r-0",
                    isWeekStart && "border-l-2 border-l-orange-200",
                    day.isToday &&
                      "bg-orange-500/10 ring-1 ring-inset ring-orange-400/50"
                  )}
                  style={{ width: CALENDAR_DAY_COLUMN_WIDTH }}
                >
                  <div className="flex flex-col items-center justify-center py-0.5">
                    <span className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                      {formatCalendarHeaderMonthYear(day.date)}
                    </span>
                    <span
                      className={cn(
                        "whitespace-nowrap text-sm font-semibold leading-tight",
                        day.isToday ? "text-orange-600" : "text-slate-900"
                      )}
                    >
                      {formatCalendarHeaderWeekdayDate(day.date)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {visibleWorkers.length === 0 && !loading ? (
            <p className="p-8 text-center text-slate-500">
              No worker schedules match the selected filters.
            </p>
          ) : null}

          {visibleWorkers.map((worker) => (
            <div
              key={worker.id}
              className={cn(
                "flex border-b border-slate-200 last:border-b-0",
                selectedWorkerId === worker.id && "bg-orange-50/80",
                getWorkerTicketStatus(worker, vocsByWorker[worker.id] ?? []) ===
                  "expired" && "bg-red-50/80"
              )}
              onClick={() => onSelectWorker(worker.id)}
              onKeyDown={(event) =>
                event.key === "Enter" && onSelectWorker(worker.id)
              }
              role="button"
              tabIndex={0}
            >
              <div
                className="sticky left-0 z-20 flex shrink-0 flex-col justify-center border-r border-slate-200 bg-white px-4 py-3 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]"
                style={{ width: CALENDAR_WORKER_COLUMN_WIDTH }}
              >
                <p className="font-semibold text-slate-900">{worker.full_name}</p>
                <p className="truncate text-xs text-slate-500">{worker.email}</p>
                {worker.trade ? (
                  <p className="text-xs text-slate-500">{worker.trade}</p>
                ) : null}
                <div className="mt-1">
                  <WorkerComplianceDot
                    worker={worker}
                    vocs={vocsByWorker[worker.id] ?? []}
                  />
                </div>
                {renderWorkerHeaderExtra ? renderWorkerHeaderExtra(worker) : null}
              </div>

              {calendarDays.map((day, index) => {
                const weekDays = getWeekDaysContaining(day.iso);
                const isWeekStart = index % 7 === 0;
                const clickable = Boolean(onDayCellClick);

                return (
                  <div
                    key={`${worker.id}-${day.iso}`}
                    role={clickable ? "button" : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    onClick={
                      clickable
                        ? () => onDayCellClick?.(worker, day)
                        : undefined
                    }
                    onKeyDown={
                      clickable
                        ? (event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              onDayCellClick?.(worker, day);
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      "shrink-0 border-r border-slate-200 p-1 last:border-r-0",
                      isWeekStart && "border-l-2 border-l-orange-100",
                      day.isToday &&
                        "bg-orange-500/5 ring-1 ring-inset ring-orange-300/40",
                      clickable &&
                        "cursor-pointer transition-colors hover:bg-orange-50/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-orange-400"
                    )}
                    style={{
                      width: CALENDAR_DAY_COLUMN_WIDTH,
                      minHeight: 52,
                    }}
                    title={
                      clickable
                        ? "Click to add pre-approved leave"
                        : undefined
                    }
                  >
                    {renderDayCell(worker, day, weekDays)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3">
        <button
          type="button"
          onClick={() => scrollByWeek(-1)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-orange-50"
        >
          <ChevronLeft className="h-4 w-4" />
          Prev Week
        </button>

        <div className="flex min-w-[160px] flex-1 items-center gap-2">
          <input
            type="range"
            min={0}
            max={100}
            step={0.5}
            value={scrollPercent}
            onChange={(event) => handleSliderChange(Number(event.target.value))}
            className="calendar-range-slider h-2 w-full cursor-pointer appearance-none rounded-full bg-slate-200 accent-orange-500"
            aria-label="Scroll calendar timeline"
          />
        </div>

        <button
          type="button"
          onClick={() => scrollByWeek(1)}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-orange-50"
        >
          Next Week
          <ChevronRight className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={scrollToToday}
          className="rounded-lg border border-orange-300 bg-white px-3 py-1.5 text-xs font-semibold text-orange-600 shadow-sm hover:bg-orange-50"
        >
          Jump to Today
        </button>

        <div className="ml-auto text-right text-xs text-slate-500">
          <p className="font-medium text-slate-700">{formatWeekRange(focusedWeekStart)}</p>
          <p>{formatCalendarScrollRange(calendarRangeStart, calendarRangeEnd)}</p>
        </div>
      </div>
    </div>
  );
}

export { SCROLL_EXTEND_DAYS };
