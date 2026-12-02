/**
 * The motion tokens for script-driven motion (DESIGN-SPEC h). CSS uses the same values as custom
 * properties in src/styles/tokens.css (`--ease-settle`, `--duration-base`, ...); tokens.test.ts keeps
 * the two in step.
 */

/** Cubic-bezier control points. Settle: arrivals. Travel: between two places. Leave: exits. */
export const easing = {
  settle: [0.16, 1, 0.3, 1],
  travel: [0.7, 0, 0.2, 1],
  leave: [0.55, 0.085, 0.68, 0.53],
} as const;

/** Milliseconds. Nothing in the app runs longer than `panel`; the last three are the pen and the landing hero. */
export const durationMs = {
  fast: 120,
  base: 200,
  panel: 320,
  pen: 450,
  reveal: 600,
  hero: 900,
} as const;

export type DurationName = keyof typeof durationMs;

/** A duration for a timer or an animation library: zero under reduced motion, like the CSS tokens. */
export function motionDuration(name: DurationName, reducedMotion: boolean): number {
  return reducedMotion ? 0 : durationMs[name];
}
