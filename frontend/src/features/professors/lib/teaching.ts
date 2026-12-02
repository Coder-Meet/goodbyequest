import type { Section } from "@/domain/section";

const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The term's sections that name this professor as an instructor (PR-04, lead ruling 13h). An
 * instructor field can list several people ("Trevor Brown, Armin Jamshidpey"), and the name has to
 * match one of them whole: "Ali" never matches "Ali Ayub".
 */
export function sectionsTaughtBy(name: string, sections: readonly Section[]): Section[] {
  const wanted = nameKey(name);
  return sections.filter((section) => section.instructor?.split(",").some((part) => nameKey(part) === wanted) === true);
}
