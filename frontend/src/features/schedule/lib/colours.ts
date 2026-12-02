import type { CourseSlot } from "@/features/course-kit";

/** The eight course colours, by slot (DESIGN-SPEC b.2). The names are what the picker prints. */
export const COURSE_COLOURS: readonly { slot: CourseSlot; name: string }[] = [
  { slot: 1, name: "Sky" },
  { slot: 2, name: "Iris" },
  { slot: 3, name: "Rose" },
  { slot: 4, name: "Lemon" },
  { slot: 5, name: "Aqua" },
  { slot: 6, name: "Plum" },
  { slot: 7, name: "Stone" },
  { slot: 8, name: "Steel" },
];

const SLOTS: readonly CourseSlot[] = COURSE_COLOURS.map((colour) => colour.slot);

export const colourName = (slot: CourseSlot) => COURSE_COLOURS[slot - 1]?.name ?? "Sky";

/**
 * Stored colours are palette indexes 0 to 7, the shape the old app kept under `cm-course-colors`,
 * so nobody's choices are lost (map 5.4); only the hues behind them changed.
 */
export type StoredColours = Readonly<Record<string, number>>;

const slotOfIndex = (index: number | undefined): CourseSlot | undefined => (index === undefined ? undefined : SLOTS[index]);

export interface CourseColours {
  /** Every course of the schedule with its slot. */
  slots: ReadonlyMap<string, CourseSlot>;
  /** Courses seen for the first time and the index each was given, to remember (SC-38). */
  added: Record<string, number>;
}

/**
 * One colour per course (SC-38). A course keeps the colour it was given before, on any schedule;
 * a course seen for the first time takes the lowest slot no other course on this schedule has, in
 * the order courses were added. Past eight courses a slot is shared, the least used one first; every
 * block prints its code, so the two stay apart.
 */
export function assignCourseColours(coursesInAddOrder: readonly string[], stored: StoredColours): CourseColours {
  const courses = [...new Set(coursesInAddOrder)];
  const slots = new Map<string, CourseSlot>();
  for (const courseId of courses) {
    const slot = slotOfIndex(stored[courseId]);
    if (slot !== undefined) slots.set(courseId, slot);
  }
  const added: Record<string, number> = {};
  for (const courseId of courses) {
    if (slots.has(courseId)) continue;
    const uses = SLOTS.map((slot) => [...slots.values()].filter((taken) => taken === slot).length);
    const fewest = Math.min(...uses);
    const index = uses.indexOf(fewest);
    const slot = SLOTS[index] ?? 1;
    slots.set(courseId, slot);
    added[courseId] = index;
  }
  return { slots, added };
}

/** Which other courses of the schedule already wear a colour: the picker says so under each swatch. */
export function coursesBySlot(slots: ReadonlyMap<string, CourseSlot>, except: string): Map<CourseSlot, string[]> {
  const bySlot = new Map<CourseSlot, string[]>();
  for (const [courseId, slot] of slots) {
    if (courseId === except) continue;
    bySlot.set(slot, [...(bySlot.get(slot) ?? []), courseId]);
  }
  return bySlot;
}
