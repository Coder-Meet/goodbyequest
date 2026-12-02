import type { Schedule } from "@/domain/schedule";
import type { Section } from "@/domain/section";
import { type Clash, clashesWith, type ConflictForSection, conflictFor, type PlanConflict, planConflicts } from "./clash";

/** One of the eight course colours (DESIGN-SPEC b.2). */
export type CourseSlot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

const SLOTS: readonly CourseSlot[] = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * Colours in the order courses were added to the schedule (its row ids grow with each add), so the
 * first course added is Sky. Past eight they repeat; every block prints its code, so two stay apart.
 */
export function courseSlotsByAddOrder(schedule: Schedule): Map<string, CourseSlot> {
  const slots = new Map<string, CourseSlot>();
  const byAddOrder = [...schedule.entries].sort((a, b) => a.rowId - b.rowId);
  for (const entry of byAddOrder) {
    const courseId = entry.section.courseId;
    if (!slots.has(courseId)) slots.set(courseId, SLOTS[slots.size % SLOTS.length] ?? 1);
  }
  return slots;
}

/** The schedule a section row is checked against: "Plan A" in the design. */
export interface ActivePlan {
  schedule: Schedule;
  sections: Section[];
  conflicts: PlanConflict[];
  slotOf: (courseId: string) => CourseSlot;
}

export function toActivePlan(schedule: Schedule, colourOf?: (courseId: string) => CourseSlot | undefined): ActivePlan {
  const sections = schedule.entries.map((entry) => entry.section);
  const byAddOrder = courseSlotsByAddOrder(schedule);
  return {
    schedule,
    sections,
    conflicts: planConflicts(sections),
    slotOf: (courseId) => colourOf?.(courseId) ?? byAddOrder.get(courseId) ?? 1,
  };
}

/** Where a section stands against the active plan. */
export type SectionPlanState =
  | { kind: "noPlan" }
  | { kind: "planned"; scheduleId: number; scheduleName: string; slot: CourseSlot; conflict: ConflictForSection | null }
  | { kind: "notPlanned"; scheduleName: string; clashes: Clash[] };

export function planStateFor(section: Section, plan: ActivePlan | null): SectionPlanState {
  if (plan === null) return { kind: "noPlan" };
  const { schedule } = plan;
  if (plan.sections.some((planned) => planned.classNumber === section.classNumber)) {
    return {
      kind: "planned",
      scheduleId: schedule.id,
      scheduleName: schedule.name,
      slot: plan.slotOf(section.courseId),
      conflict: conflictFor(section.classNumber, plan.conflicts),
    };
  }
  return { kind: "notPlanned", scheduleName: schedule.name, clashes: clashesWith(section, plan.sections) };
}
