import { COURSE_SLOT, type CourseCode, type CourseSlot } from "./snapshot";

/** A course's field and the deep printed on it (DESIGN-SPEC b.2). Written out so Tailwind sees each class. */
const FIELD: Readonly<Record<CourseSlot, string>> = {
  c1: "bg-c1 text-c1-deep",
  c2: "bg-c2 text-c2-deep",
  c3: "bg-c3 text-c3-deep",
  c4: "bg-c4 text-c4-deep",
  c5: "bg-c5 text-c5-deep",
};

/** The dashed outline of a proposed block, in the course's line colour (its deep by day, its field at night). */
const OUTLINE: Readonly<Record<CourseSlot, string>> = {
  c1: "outline-c1-line",
  c2: "outline-c2-line",
  c3: "outline-c3-line",
  c4: "outline-c4-line",
  c5: "outline-c5-line",
};

export const fieldClass = ({ courseId }: { courseId: CourseCode }): string => FIELD[COURSE_SLOT[courseId]];

export const outlineClass = ({ courseId }: { courseId: CourseCode }): string => OUTLINE[COURSE_SLOT[courseId]];
