import type { Section } from "@/domain/section";
import { type ActivePlan, type CourseSlot, sortSections } from "@/features/course-kit";

/** The course as it sits in the student's active plan. */
export interface CoursePlacement {
  scheduleName: string;
  /** The course's colour in that schedule. */
  slot: CourseSlot;
  /** Its sections in the plan, in UW's order. */
  sections: Section[];
}

/**
 * Where the course sits in the plan the section rows are checked against, or null when it is not in
 * it (or there is no plan yet). The header takes the course's colour only then: a course colour means
 * "in your schedule" (DESIGN-SPEC m.4).
 */
export function placementOf(plan: ActivePlan | null, courseId: string): CoursePlacement | null {
  if (plan === null) return null;
  const sections = plan.sections.filter((section) => section.courseId === courseId);
  if (sections.length === 0) return null;
  return { scheduleName: plan.schedule.name, slot: plan.slotOf(courseId), sections: sortSections(sections) };
}
