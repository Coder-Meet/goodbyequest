import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import {
  ANIMATION_NAMES,
  DURATION_NAMES,
  EASING_NAMES,
  FONT_SIZE_NAMES,
  FONT_WEIGHT_NAMES,
  RADIUS_NAMES,
  SHADOW_NAMES,
  SPACING_NAMES,
} from "@/styles/themeNames";

/**
 * tailwind-merge has to know the theme's own class names. Without them it takes `text-ui` (a font
 * size) for a text colour and drops it next to `text-foreground`, and it never lets `h-auto` replace
 * `h-control`, so the stylesheet's order decides instead of the order of the classes.
 */
const merge = extendTailwindMerge({
  extend: {
    theme: {
      // Every spacing group reads this scale: padding, margin, gap, inset, w, h, size, min and max.
      spacing: [...SPACING_NAMES],
      borderRadius: [...RADIUS_NAMES],
    },
    classGroups: {
      "font-size": [{ text: [...FONT_SIZE_NAMES] }],
      "font-weight": [{ font: [...FONT_WEIGHT_NAMES] }],
      shadow: [{ shadow: [...SHADOW_NAMES] }],
      ease: [{ ease: [...EASING_NAMES] }],
      duration: [{ duration: [...DURATION_NAMES] }],
      animate: [{ animate: [...ANIMATION_NAMES] }],
    },
  },
});

/** Joins class names and lets a later Tailwind class win over an earlier one for the same property. */
export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
