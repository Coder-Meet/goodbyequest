import type { Weekday } from "@/domain/dayPattern";
import type { Section } from "@/domain/section";
import { timeToMinutes } from "@/domain/time";

/** The header's meeting field (DESIGN-SPEC f, Course): Monday to Friday, 08:00 to 20:00, by half hours. */
export const FIELD_DAYS: readonly Weekday[] = [1, 2, 3, 4, 5];
const FIELD_START_MINUTES = 8 * 60;
const FIELD_END_MINUTES = 20 * 60;
const STEP_MINUTES = 30;

export const FIELD_ROWS = (FIELD_END_MINUTES - FIELD_START_MINUTES) / STEP_MINUTES;

/**
 * Which sections meet in each half hour of the week: `lattice[row][column]` lists the class numbers
 * that light that cell (row 0 is 08:00 to 08:30, column 0 is Monday). A section with no set time
 * lights nothing; a weekend meeting or one outside the field's hours is not drawn, as the caption says.
 */
export function meetingLattice(sections: readonly Pick<Section, "classNumber" | "days" | "time">[]): number[][][] {
  const lattice = Array.from({ length: FIELD_ROWS }, () => FIELD_DAYS.map((): number[] => []));
  for (const section of sections) {
    if (section.time === null) continue;
    const start = timeToMinutes(section.time.start);
    const end = timeToMinutes(section.time.end);
    lattice.forEach((cells, row) => {
      const from = FIELD_START_MINUTES + row * STEP_MINUTES;
      if (start >= from + STEP_MINUTES || end <= from) return;
      FIELD_DAYS.forEach((day, column) => {
        if (section.days.includes(day)) cells[column]?.push(section.classNumber);
      });
    });
  }
  return lattice;
}
