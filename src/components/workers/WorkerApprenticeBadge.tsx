import { formatApprenticeYearLabel, type ApprenticeYear } from "@/lib/worker-apprentice";
import { cn } from "@/lib/utils";

interface WorkerApprenticeBadgeProps {
  className?: string;
  apprenticeYear?: ApprenticeYear | number | null;
}

export default function WorkerApprenticeBadge({
  className,
  apprenticeYear,
}: WorkerApprenticeBadgeProps) {
  const yearLabel = formatApprenticeYearLabel(apprenticeYear as ApprenticeYear | null);
  return (
    <span
      className={cn(
        "rounded bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700",
        className
      )}
    >
      {yearLabel ? `Apprentice · ${yearLabel}` : "Apprentice"}
    </span>
  );
}
