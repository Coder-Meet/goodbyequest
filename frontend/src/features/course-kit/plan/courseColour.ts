import type { CourseSlot } from "../lib/plan";

/**
 * Tailwind needs whole class names in the source, so each course colour's classes are spelled out.
 * The swatch is the field with a 1.5px deep outline; a planned row carries a 3px edge in the field.
 */
export const SWATCH_CLASS: Readonly<Record<CourseSlot, string>> = {
  1: "bg-c1 shadow-[inset_0_0_0_1.5px_hsl(var(--c1-deep))]",
  2: "bg-c2 shadow-[inset_0_0_0_1.5px_hsl(var(--c2-deep))]",
  3: "bg-c3 shadow-[inset_0_0_0_1.5px_hsl(var(--c3-deep))]",
  4: "bg-c4 shadow-[inset_0_0_0_1.5px_hsl(var(--c4-deep))]",
  5: "bg-c5 shadow-[inset_0_0_0_1.5px_hsl(var(--c5-deep))]",
  6: "bg-c6 shadow-[inset_0_0_0_1.5px_hsl(var(--c6-deep))]",
  7: "bg-c7 shadow-[inset_0_0_0_1.5px_hsl(var(--c7-deep))]",
  8: "bg-c8 shadow-[inset_0_0_0_1.5px_hsl(var(--c8-deep))]",
};

export const PLANNED_EDGE_CLASS: Readonly<Record<CourseSlot, string>> = {
  1: "shadow-[inset_3px_0_0_hsl(var(--c1))]",
  2: "shadow-[inset_3px_0_0_hsl(var(--c2))]",
  3: "shadow-[inset_3px_0_0_hsl(var(--c3))]",
  4: "shadow-[inset_3px_0_0_hsl(var(--c4))]",
  5: "shadow-[inset_3px_0_0_hsl(var(--c5))]",
  6: "shadow-[inset_3px_0_0_hsl(var(--c6))]",
  7: "shadow-[inset_3px_0_0_hsl(var(--c7))]",
  8: "shadow-[inset_3px_0_0_hsl(var(--c8))]",
};
