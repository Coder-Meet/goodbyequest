import { useMemo } from "react";
import { useInView } from "@/lib/hooks/useInView";
import { cn } from "@/lib/cn";
import { handwriting, PEN_STROKES, strikePath } from "./strokes";

/**
 * The student's blue ballpoint (DESIGN-SPEC a and e). It has exactly three jobs: the hero aside, a
 * Schedule AI proposal's number on the week, and the applied tick. Nowhere else: not in empty
 * states, sign-in, settings, the tour, toasts, icons or decoration. It never crosses printed words.
 *
 * One stroke logic for every mark: the `pen` colour, round caps and joins, a non-scaling stroke at
 * `--pen-w` (2px in the app, 2.5px on landing figures). The strike alone is a filled outline.
 */

/** "mount": draws once when it appears. "view": waits until half of it is in view, then draws once. */
export type PenDraw = "none" | "mount" | "view";

/** 2px in the app, 2.5px on landing figures, 3px for the applied tick. */
export type PenWeight = 2 | 2.5 | 3;

const WEIGHT_CLASS: Record<PenWeight, string> = { 2: "[--pen-w:2px]", 2.5: "[--pen-w:2.5px]", 3: "[--pen-w:3px]" };

interface PenMarkProps {
  className?: string;
  weight?: PenWeight;
  draw?: PenDraw;
}

/** Shared by every mark: the draw-once reveal (it waits for half of the mark to be in view when asked). */
function usePenDraw(draw: PenDraw = "none") {
  const { ref, inView } = useInView<SVGSVGElement>({ threshold: 0.5, once: true });
  return {
    ref: draw === "view" ? ref : undefined,
    "data-pen-draw": draw === "none" ? undefined : draw === "view" && !inView ? "waiting" : "drawing",
  };
}

const markClass = (weight: PenWeight | undefined, className: string | undefined) =>
  cn("pen-mark overflow-visible text-pen", weight !== undefined && WEIGHT_CLASS[weight], className);

function StrokeMark({
  viewBox,
  d,
  className,
  weight,
  draw,
  sweep = false,
}: PenMarkProps & { viewBox: string; d: string; sweep?: boolean }) {
  const drawing = usePenDraw(draw);
  return (
    <svg
      viewBox={viewBox}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      className={cn(markClass(weight, className), sweep && "pen-sweep")}
      {...drawing}
    >
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        style={{ strokeWidth: "var(--pen-w, 2px)" }}
      />
    </svg>
  );
}

/** The strike with pressure. Only on the hero headline ("Quest.") and the reduced mark. */
export function PenStrike({ seed = 3, className, draw }: Omit<PenMarkProps, "weight"> & { seed?: number }) {
  const d = useMemo(() => strikePath(seed), [seed]);
  const drawing = usePenDraw(draw);
  return (
    <svg
      viewBox="0 0 240 24"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      className={markClass(undefined, className)}
      {...drawing}
    >
      <path d={d} fill="currentColor" />
    </svg>
  );
}

/** The circle: round a P-number only, at least 6px clear of anything printed. Sweeps round when drawn. */
export function PenCircle(props: PenMarkProps) {
  return <StrokeMark {...PEN_STROKES.circle} sweep {...props} />;
}

/** The applied tick: once, on the block that was applied. 3px. */
export function PenTick({ weight = 3, ...props }: PenMarkProps) {
  return <StrokeMark {...PEN_STROKES.tick} weight={weight} {...props} />;
}

/** The arrow: only with the hero aside, from the note back to the struck word. */
export function PenArrow(props: PenMarkProps) {
  return <StrokeMark {...PEN_STROKES.arrow} {...props} />;
}

/**
 * A handwritten note in single strokes. Its text is its accessible name, unless it sits inside
 * something that already says it (`decorative`). Only the letters of the hero aside, "P" and the
 * digits are drawn; anything else throws.
 */
export function PenNote({
  text,
  seed = 7,
  decorative = false,
  className,
  weight,
  draw,
}: PenMarkProps & { text: string; seed?: number; decorative?: boolean }) {
  const path = useMemo(() => handwriting(text, seed), [text, seed]);
  const drawing = usePenDraw(draw);
  return (
    <svg
      viewBox={path.viewBox}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : text}
      aria-hidden={decorative ? true : undefined}
      focusable="false"
      data-pen-note=""
      className={markClass(weight, cn("h-[26px] w-auto", className))}
      {...drawing}
    >
      <path
        d={path.d}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        style={{ strokeWidth: "var(--pen-w, 2px)" }}
      />
    </svg>
  );
}

export type ProposalNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/**
 * A proposal's number written on the week: a 46 × 34 box on calendar ground above the proposed
 * block's top-right corner (its bottom edge at least 6px above the dashed outline), with the
 * handwritten numeral and the circle round it. The page places it; its name is "P1" and so on.
 */
export function PenProposalMark({
  number,
  className,
  draw = "none",
}: {
  number: ProposalNumber;
  className?: string;
  draw?: PenDraw;
}) {
  return (
    <span role="img" aria-label={`P${number}`} className={cn("pointer-events-none relative block h-[34px] w-[46px]", className)}>
      <PenCircle draw={draw} className="absolute inset-0 h-full w-full" />
      <PenNote text={`P${number}`} seed={number + 11} draw={draw} decorative className="absolute left-3 top-[7px] h-5" />
    </span>
  );
}
