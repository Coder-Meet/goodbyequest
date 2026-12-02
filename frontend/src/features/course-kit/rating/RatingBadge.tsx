import { cn } from "@/lib/cn";
import { RATING_LABELS, type RatingKind, type RatingReading, ratingSentence, readRating } from "../lib/ratings";

export interface RatingBadgeProps {
  kind: RatingKind;
  /** On the 0 to 5 scale; 0 and null mean nobody has rated it. */
  value: number | null | undefined;
  /**
   * `value`: the number alone, for a column headed Liked, Easy, Useful (Courses, More CS courses).
   * `short`: "L 3.7", for a phone's course row. `stacked`: the name over the number (a preview card).
   */
  layout?: "value" | "short" | "stacked";
  className?: string;
}

/**
 * A UW Flow rating (CO-20 to CO-22): one decimal in mono, ink only. Pointing at it gives its word
 * ("Liked 3.9 of 5 · Mixed"), and a screen reader hears the same. A rating nobody has given prints a
 * dash, never 0.0.
 */
export function RatingBadge({ kind, value, layout = "value", className }: RatingBadgeProps) {
  const reading = readRating(kind, value);
  const sentence = ratingSentence(kind, reading);
  const number = <RatingNumber reading={reading} />;
  if (layout === "stacked") {
    return (
      <span title={sentence} className={cn("grid gap-0.5", className)}>
        <span aria-hidden="true" className="text-small text-muted-foreground">
          {RATING_LABELS[kind]}
        </span>
        {number}
        <span className="sr-only">{sentence}</span>
      </span>
    );
  }
  return (
    <span title={sentence} className={cn("inline-flex items-baseline gap-1 whitespace-nowrap", className)}>
      {layout === "short" && (
        <span aria-hidden="true" className="font-mono text-small text-muted-foreground">
          {RATING_LABELS[kind].charAt(0)}
        </span>
      )}
      {number}
      <span className="sr-only">{sentence}</span>
    </span>
  );
}

function RatingNumber({ reading }: { reading: RatingReading | null }) {
  return reading === null ? (
    <span aria-hidden="true" className="font-mono text-data text-subtle">
      –
    </span>
  ) : (
    <span aria-hidden="true" className="font-mono text-data font-medium tabular">
      {reading.text}
    </span>
  );
}
