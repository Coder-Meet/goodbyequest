import { cn } from "@/lib/cn";
import { formatCount, plural, pluralize } from "@/lib/format";

export interface ResultCountProps {
  /** Matches for the search on screen; null until its first answer (CO-12). */
  total: number | null;
  /** How many filters are on; left out where the filters have their own count (the phone's button). */
  filters?: number;
  className?: string;
}

/**
 * "10,950 courses · no filters" (CO-11, CO-12; DESIGN-SPEC i): the total with thousands separators
 * and the right plural, a dash until the search has answered, never "0 courses" before it has.
 * Announced politely when it changes.
 */
export function ResultCount({ total, filters, className }: ResultCountProps) {
  return (
    <p role="status" className={cn("whitespace-nowrap text-small text-muted-foreground", className)}>
      <b className="font-mono text-data font-semibold text-foreground tabular">{total === null ? "–" : formatCount(total)}</b>{" "}
      {pluralize(total ?? 0, "course")}
      {filters !== undefined && ` · ${filters === 0 ? "no filters" : plural(filters, "filter")}`}
    </p>
  );
}
