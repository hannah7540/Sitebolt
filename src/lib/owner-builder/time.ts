/** NSW local time for Owner-Builder gate displays and CSV export. */
export const OB_TIME_ZONE = "Australia/Sydney";

const nswDateTime = new Intl.DateTimeFormat("en-AU", {
  timeZone: OB_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** Format ISO timestamptz as NSW local e.g. `07/12/2026, 10:15 am`. */
export function formatObNswDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return nswDateTime.format(date);
}
