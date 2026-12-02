import { cn } from "@/lib/cn";
import { formatCount } from "@/lib/format";
import { Meter } from "./Meter";
import type { StatusTone } from "./StatusBadge";

export interface SeatCountProps {
  enrolled: number;
  capacity: number;
  /** The data layer's seat status for these numbers. */
  status: StatusTone;
  /** 20/24 for the watchlist; 13/18 elsewhere. */
  size?: "default" | "large";
  className?: string;
}

/**
 * A seat count (DESIGN-SPEC e, Seat meter): the count in ink, the capacity one step muted
 * ("73/81"), a 48 × 4 meter below. 0/0 reads "Seats N/A". Live: a screen reader hears the new
 * numbers when they refresh. Waitlist numbers are not in the data and are never shown.
 */
export function SeatCount({ enrolled, capacity, status, size = "default", className }: SeatCountProps) {
  const large = size === "large";
  if (status === "unknown") {
    return (
      <span aria-live="polite" className={cn("whitespace-nowrap text-dense text-subtle", className)}>
        Seats N/A
      </span>
    );
  }
  return (
    <span aria-live="polite" className={cn("inline-grid justify-items-end gap-[3px]", className)}>
      <span className={cn("whitespace-nowrap font-mono tabular", large ? "text-[1.25rem] leading-6" : "text-data")}>
        <span aria-hidden="true">
          {formatCount(enrolled)}
          <span className="text-subtle">/{formatCount(capacity)}</span>
        </span>
        <span className="sr-only">
          {formatCount(enrolled)} of {formatCount(capacity)} seats taken
        </span>
      </span>
      <Meter value={enrolled / capacity} tone={status} />
    </span>
  );
}
