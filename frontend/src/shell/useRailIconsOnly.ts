import { useMediaQuery } from "@/lib/hooks/useMediaQuery";

/** Between 768 and 1199px the rail shows icons only, whatever the student chose (DESIGN-SPEC d.3). */
export const ICONS_ONLY_WIDTHS = "(min-width: 768px) and (max-width: 1199px)";

/** Below 768px the rail is not shown; the phone header and tab bar take its place (DESIGN-SPEC d.4). */
export const RAIL_HIDDEN_WIDTHS = "(max-width: 767px)";

/**
 * Whether the rail shows icons only: collapsed by the student (SH-06), or a width that leaves room
 * for no more. Below 768px the rail is not shown at all; the tab bar takes its place.
 */
export function useRailIconsOnly(collapsed: boolean): boolean {
  const narrow = useMediaQuery(ICONS_ONLY_WIDTHS);
  return collapsed || narrow;
}
