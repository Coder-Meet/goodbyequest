import { schedulesResponseSchema } from "@/api/schemas/schedules";
import { parseLocalDate, type LocalDate } from "@/domain/dates";
import { type Commute, normalizeSchedule, type Schedule } from "@/domain/schedule";
import { normalizeSection, type RawSectionFields, type Section } from "@/domain/section";
import scheduleFixtures from "@/demo/fixtures/schedule.fixtures.json";

/** A section the way the backend would send it, made into the view model. Only tests use this. */
export function section(classNumber: number, raw: Partial<RawSectionFields> = {}): Section {
  return normalizeSection(classNumber, {
    course_id: "CS 135",
    section_code: "LEC 001",
    professor: "TBA",
    day_pattern: "MWF",
    start_time: "10:30",
    end_time: "11:20",
    location: "UW U",
    seats_current: 50,
    seats_capacity: 100,
    date_start: null,
    date_end: null,
    ...raw,
  });
}

/** "2027-01-11" as a LocalDate; throws on a typo so a test never runs on a wrong date. */
export function day(iso: string): LocalDate {
  const date = parseLocalDate(iso);
  if (date === null) throw new Error(`Not a date: ${iso}`);
  return date;
}

/** Schedule 7 of `schedule.fixtures.json`: synthetic Winter 2026 data with every shape the parser meets, read as the app reads it. */
export const fixtureSchedule: Schedule = (() => {
  const [first] = schedulesResponseSchema.parse(scheduleFixtures["GET /api/schedules?term=1261"]).map(normalizeSchedule);
  if (first === undefined) throw new Error("schedule.fixtures.json has no schedule");
  return first;
})();

export const fixtureSections: Section[] = fixtureSchedule.entries.map((entry) => entry.section);

/** A fixture section by class number. */
export function fixtureSection(classNumber: number): Section {
  const found = fixtureSections.find((candidate) => candidate.classNumber === classNumber);
  if (found === undefined) throw new Error(`No fixture section ${classNumber}`);
  return found;
}

export function commute(raw: Partial<Commute> = {}): Commute {
  return {
    fromCourse: "CS 135",
    toCourse: "ECE 105",
    from: { building: "MC", name: null },
    to: { building: "RCH", name: null },
    minutes: 4,
    gapMinutes: 10,
    day: 2,
    exceedsGap: false,
    ...raw,
  };
}
