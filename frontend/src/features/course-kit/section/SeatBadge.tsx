import { SeatCount } from "@/components/common/SeatCount";
import { StatusBadge } from "@/components/common/StatusBadge";
import type { Seats } from "@/domain/seats";
import { cn } from "@/lib/cn";
import { formatClock } from "@/lib/format";

export interface SeatBadgeProps {
  seats: Seats;
  /** 20/24 numbers for the watchlist; 13/18 elsewhere. */
  size?: "default" | "large";
  /** When the numbers were read: printed after the status, "Full at 15:22". */
  asOf?: Date | null;
  className?: string;
}

/**
 * A section's seats in one piece (DESIGN-SPEC e, Seat meter and Status mark): the count over its
 * meter, then the status as a mark and a word, never colour alone. Full is 100% or more (127 of 125),
 * nearly full from 90%; unknown seats (0/0) read "Seats N/A" and carry no status. Section rows put
 * the count and the status in their own columns instead (see `SectionRow`).
 */
export function SeatBadge({ seats, size = "default", asOf = null, className }: SeatBadgeProps) {
  const { status } = seats;
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      <SeatCount enrolled={seats.enrolled} capacity={seats.capacity} status={status} size={size} />
      {status !== "unknown" && (
        <span className="inline-flex items-baseline gap-1.5">
          <StatusBadge tone={status} />
          {asOf !== null && (
            <span className="text-small text-muted-foreground">
              at <time dateTime={asOf.toISOString()} className="font-mono tabular">{formatClock(asOf)}</time>
            </span>
          )}
        </span>
      )}
    </span>
  );
}
