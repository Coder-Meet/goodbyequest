import { brand } from "@/content/brand";
import { cn } from "@/lib/cn";

/**
 * The brand (DESIGN-SPEC k). The wordmark is "Goodbye" and "Quest" outlined from Bricolage, never
 * struck at this size; the reduced mark is the Q reversed out of an ink square with the pressure
 * strike in cobalt. Both are drawn from SVG files in public/brand as CSS masks, so they take the
 * theme's ink and cost no script.
 */

/** Width over height of the wordmark's outline. */
const WORDMARK_RATIO = 5788 / 859;
const STRIKE_COLOUR = "bg-[#2F55E8]"; // the strike is this cobalt in both themes (spec k)

// Written out in full: Tailwind only generates classes it can read in the source.
const WORDMARK_MASK = "[mask:url('/brand/wordmark.svg')_center/contain_no-repeat]";
const MARK_GROUND_MASK = "[mask:url('/brand/mark-ground.svg')_center/contain_no-repeat]";
const MARK_STRIKE_MASK = "[mask:url('/brand/mark-strike.svg')_center/contain_no-repeat]";

/** The wordmark alone, at a given height in px (18 at least). */
export function Wordmark({ height = 17, className }: { height?: number; className?: string }) {
  return (
    <span
      role="img"
      aria-label={brand.name}
      className={cn("inline-block shrink-0 bg-foreground", WORDMARK_MASK, className)}
      style={{ height, width: height * WORDMARK_RATIO }}
    />
  );
}

/** The reduced mark, 24px and up. Decorative beside the wordmark; give it `label` when it stands alone. */
export function BrandMark({ size = 24, label, className }: { size?: number; label?: string; className?: string }) {
  return (
    <span
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined ? true : undefined}
      className={cn("relative inline-block shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <span className={cn("absolute inset-0 bg-ink", MARK_GROUND_MASK)} />
      <span className={cn("absolute inset-0", STRIKE_COLOUR, MARK_STRIKE_MASK)} />
    </span>
  );
}

/** Mark and wordmark side by side, as in the rail's brand row (mark 24, wordmark 17). */
export function BrandLockup({ markSize = 24, wordmarkHeight = 17, className }: { markSize?: number; wordmarkHeight?: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <BrandMark size={markSize} />
      <Wordmark height={wordmarkHeight} />
    </span>
  );
}
