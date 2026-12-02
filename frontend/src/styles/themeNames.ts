/**
 * The names the theme adds to Tailwind's scales (DESIGN-SPEC b.3 to b.5), in one list that both
 * sides read: tailwind.config.ts must give each a value (its objects are typed against these lists),
 * and `cn` tells tailwind-merge about each, so `cn("h-control", "h-auto")` keeps only `h-auto`.
 * A name Tailwind knows but tailwind-merge does not is never replaced by a later class.
 */

export const SPACING_NAMES = [
  "rail",
  "rail-collapsed",
  "page-head",
  "tabbar",
  "touch",
  "control",
  "control-dense",
  "control-large",
  "code-col",
  "seats-col",
  "margin",
  "gutter",
] as const;

export const FONT_SIZE_NAMES = ["display-xl", "display-l", "title-1", "page-title", "title-2", "title-3", "lede", "body", "ui", "dense", "data", "label", "small"] as const;

export const FONT_WEIGHT_NAMES = ["title", "code"] as const;

/** Only the radius Tailwind's own names (none, sm, md, lg) do not cover. */
export const RADIUS_NAMES = ["tut"] as const;

export const SHADOW_NAMES = ["float"] as const;

export const EASING_NAMES = ["settle", "travel", "leave"] as const;

export const DURATION_NAMES = ["fast", "base", "panel", "pen", "reveal", "hero"] as const;

export const ANIMATION_NAMES = [
  "rise",
  "sink",
  "dialog-in",
  "dialog-out",
  "fade-in",
  "fade-out",
  "fade-in-reduced",
  "fade-out-reduced",
  "sheet-in-bottom",
  "sheet-out-bottom",
  "sheet-in-top",
  "sheet-out-top",
  "sheet-in-left",
  "sheet-out-left",
  "sheet-in-right",
  "sheet-out-right",
  "settle-in",
  "caret-blink",
] as const;

/** A theme object holding exactly the listed names. */
export type Scale<Names extends readonly string[], Value = string> = Record<Names[number], Value>;
