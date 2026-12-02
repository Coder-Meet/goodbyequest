import { cn } from "@/lib/cn";
import { RATING_LABELS, type RatingKind, type RatingReading, readRating } from "../lib/ratings";

export interface RatingBarProps {
  kind: RatingKind;
  /** On the 0 to 5 scale; 0 and null mean nobody has rated it. */
  value: number | null | undefined;
  className?: string;
}

/**
 * One rating as a bar (CD-06, CD-07; DESIGN-SPEC course page, Ratings): the name, an ink bar filled
 * to value/5, the number, then its level as three slots and a word ("On the hard side"). Ink only:
 * seats are the one traffic-light scale. A rating nobody has given says so instead of drawing 0.
 */
export function RatingBar({ kind, value, className }: RatingBarProps) {
  const reading = readRating(kind, value);
  return (
    <div
      className={cn(
        "grid min-h-11 grid-cols-[56px_minmax(60px,1fr)_32px] items-center gap-x-2.5 gap-y-1 border-b border-border py-2",
        "tablet:grid-cols-[72px_minmax(120px,1fr)_40px_170px] tablet:gap-x-3 tablet:py-0",
        className,
      )}
    >
      <span className="font-medium">{RATING_LABELS[kind]}</span>
      {reading === null ? (
        <span className="col-span-2 text-dense text-subtle tablet:col-span-3">No ratings yet</span>
      ) : (
        <>
          {/* The number and the word beside it say what the bar draws. */}
          <span aria-hidden="true" className="relative h-2.5 bg-border">
            <span className="absolute inset-y-0 left-0 bg-foreground" style={{ width: `${(Math.min(reading.value, 5) / 5) * 100}%` }} />
          </span>
          <b className="text-right font-mono text-data font-medium tabular">{reading.text}</b>
          <RatingLevel reading={reading} className="col-span-3 pl-[66px] tablet:col-span-1 tablet:pl-0" />
        </>
      )}
    </div>
  );
}

/** The level as three slots and its word: "▮▮▯ Manageable". */
export function RatingLevel({ reading, className }: { reading: RatingReading; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-dense text-muted-foreground", className)}>
      <span aria-hidden="true" className="inline-flex items-center gap-0.5 text-foreground">
        {[1, 2, 3].map((slot) => (
          <i key={slot} className={cn("inline-block h-2.5 w-1.5", slot <= reading.slots ? "bg-current" : "shadow-[inset_0_0_0_1.5px_currentColor]")} />
        ))}
      </span>
      {reading.word}
    </span>
  );
}
