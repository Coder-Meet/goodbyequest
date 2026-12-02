import type { Section, SectionType } from "@/domain/section";
import { sortSections } from "@/features/course-kit";

/** Section types a student takes one of per course; two of these is a mistake worth saying. Tests come in series. */
const ONE_PER_COURSE: readonly SectionType[] = ["LEC", "TUT", "LAB", "SEM"];

export interface DuplicateType {
  courseId: string;
  type: SectionType;
  sections: Section[];
}

/** Courses holding two sections of the same type ("Plan A has two CS 341 lectures"). */
export function duplicateTypes(sections: readonly Section[]): DuplicateType[] {
  const groups = new Map<string, DuplicateType>();
  for (const section of sortSections(sections)) {
    if (section.type === null || !ONE_PER_COURSE.includes(section.type)) continue;
    const key = `${section.courseId}|${section.type}`;
    const group = groups.get(key) ?? { courseId: section.courseId, type: section.type, sections: [] };
    group.sections.push(section);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => group.sections.length > 1);
}

/** Full sections in the schedule, in UW's order: each gets its own warning with its watch state. */
export function fullSections(sections: readonly Section[]): Section[] {
  return sortSections(sections.filter((section) => section.seats.status === "full"));
}
