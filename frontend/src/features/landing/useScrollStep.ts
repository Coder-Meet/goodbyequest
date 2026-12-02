import { useLayoutEffect, useState } from "react";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import type { Step } from "./how";

/**
 * Where the one scroll-linked piece of the page runs (DESIGN-SPEC h): a wide screen, with motion
 * allowed. Everywhere else How it works shows its second state and is not pinned.
 */
export const LINKED_QUERY = "(min-width: 1101px) and (prefers-reduced-motion: no-preference)";

/** The state for how far the tall section has been scrolled through: it changes at a third and two thirds. */
export function stepAt(progress: number): Step {
  if (progress < 1 / 3) return 1;
  return progress < 2 / 3 ? 2 : 3;
}

/** How far through a section the reader is: 0 when its top meets the top of the window, 1 when its end meets the bottom. */
export function scrollProgress(top: number, height: number, viewportHeight: number): number {
  const span = height - viewportHeight;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, -top / span));
}

export interface ScrollStep {
  step: Step;
  linked: boolean;
  /**
   * True from two frames after the first reading, while linked: only then may the states crossfade
   * and the sentence be a live region. Before, the section shows its reading as it is, so a page
   * that loads mid-way never fades from the state the section mounted with, nor announces it.
   */
  settled: boolean;
}

/**
 * The state How it works shows, and whether it follows the scroll. Linked, it reads the section's
 * position before the first paint, then once per frame while the page scrolls or resizes; otherwise
 * it is the proposal, step 2.
 */
export function useScrollStep(section: HTMLElement | null): ScrollStep {
  const linked = useMediaQuery(LINKED_QUERY);
  const [step, setStep] = useState<Step>(2);
  const [settled, setSettled] = useState(false);

  // A layout effect, so the first reading is what the first paint shows.
  useLayoutEffect(() => {
    if (!linked || section === null) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const { top, height } = section.getBoundingClientRect();
      setStep(stepAt(scrollProgress(top, height, window.innerHeight)));
    };
    const onChange = () => {
      if (frame === 0) frame = window.requestAnimationFrame(measure);
    };
    measure();
    // Two frames, so at least one paint shows the reading before transitions are switched on.
    let settleFrame = window.requestAnimationFrame(() => {
      settleFrame = window.requestAnimationFrame(() => setSettled(true));
    });
    window.addEventListener("scroll", onChange, { passive: true });
    window.addEventListener("resize", onChange);
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(settleFrame);
      setSettled(false);
      window.removeEventListener("scroll", onChange);
      window.removeEventListener("resize", onChange);
    };
  }, [linked, section]);

  return { step: linked ? step : 2, linked, settled: linked && settled };
}
