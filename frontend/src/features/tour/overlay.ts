import type { CSSProperties } from "react";
import { cn } from "@/lib/cn";
import type { NavigationRegion } from "./navigationLayout";

/** The scrim and the ring fade in and out together, as one layer over the app. */
export const OVERLAY_FADE = "data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out";

/**
 * The scrim (`.tour-scrim`: `left: var(--rail)`, or `bottom: tabbar` on a phone). With the
 * navigation on screen it is a clear box over the rail or the tab bar whose shadow dims everything
 * else, so the destination's ring shows on undimmed ground; without it (the phone menu is closed)
 * it dims the whole screen.
 */
export function scrimProps(region: NavigationRegion | null): { className: string; style?: CSSProperties } {
  const base = cn("fixed z-50", OVERLAY_FADE);
  return region === null
    ? { className: cn(base, "inset-0 bg-[var(--scrim)]") }
    : { className: base, style: { ...region.box, boxShadow: "0 0 0 200vmax var(--scrim)" } };
}
