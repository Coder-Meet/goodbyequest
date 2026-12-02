import { addDays, compareLocalDates, type LocalDate } from "@/domain/dates";
import type { Weekday } from "@/domain/dayPattern";
import type { Section } from "@/domain/section";
import { timeToMinutes } from "@/domain/time";
import { isWithin, WEEK_ORDER, weekdayOf } from "./calendar";

/** One weekly meeting of a section: what the week draws as one block. Minutes since midnight. */
export interface Meeting {
  section: Section;
  day: Weekday;
  start: number;
  end: number;
}

/**
 * A section's weekly meetings: one per meeting day, at its start time, as long as it lasts (SC-19).
 * A section without both days and a time has none; it goes on the shelf instead, never on a
 * made-up slot (SC-24, SC-25).
 */
export function meetingsOf(section: Section): Meeting[] {
  const { time } = section;
  if (time === null) return [];
  const start = timeToMinutes(time.start);
  const end = timeToMinutes(time.end);
  return WEEK_ORDER.filter((day) => section.days.includes(day)).map((day) => ({ section, day, start, end }));
}

/**
 * Whether a section meets on a date (SC-23): on one of its days, and inside its first and last day
 * when it has them, so a one-day test shows in its own week only. Without dates, every matching
 * weekday.
 */
export function meetsOn(section: Pick<Section, "days" | "dates">, date: LocalDate): boolean {
  if (!section.days.includes(weekdayOf(date))) return false;
  return section.dates === null || isWithin(date, section.dates.start, section.dates.end);
}

/**
 * Whether two sections both meet on some date that falls on `day`: a test on Mar 2 is never next to
 * a lecture that ended in February. A section without dates runs all term.
 */
export function shareADateOn(a: Pick<Section, "dates">, b: Pick<Section, "dates">, day: Weekday): boolean {
  if (a.dates === null || b.dates === null) {
    const dates = a.dates ?? b.dates;
    return dates === null || fallsOn(dates.start, dates.end, day);
  }
  const start = compareLocalDates(a.dates.start, b.dates.start) >= 0 ? a.dates.start : b.dates.start;
  const end = compareLocalDates(a.dates.end, b.dates.end) <= 0 ? a.dates.end : b.dates.end;
  return fallsOn(start, end, day);
}

/** Whether a date from `start` to `end` (inclusive) is a `day`. */
function fallsOn(start: LocalDate, end: LocalDate, day: Weekday): boolean {
  for (let date = start, step = 0; step < 7 && compareLocalDates(date, end) <= 0; date = addDays(date, 1), step += 1) {
    if (weekdayOf(date) === day) return true;
  }
  return false;
}

/** The meetings drawn on one date, earliest first; at the same time, in course order (the left one first). */
export function meetingsOnDate(sections: readonly Section[], date: LocalDate): Meeting[] {
  const day = weekdayOf(date);
  return sections
    .filter((section) => meetsOn(section, date))
    .flatMap((section) => meetingsOf(section).filter((meeting) => meeting.day === day))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.section.courseId.localeCompare(b.section.courseId) || a.section.classNumber - b.section.classNumber);
}

/**
 * The sections the grid cannot place: online with no meeting, nothing posted, or days with no time
 * ("time TBA"). They sit on the "No set time" shelf.
 */
export function shelfSections(sections: readonly Section[]): Section[] {
  return sections
    .filter((section) => section.meeting !== "scheduled")
    .sort((a, b) => a.courseId.localeCompare(b.courseId) || a.classNumber - b.classNumber);
}

/** The weekdays any of these sections meets on. */
export function classDays(sections: readonly Section[]): Weekday[] {
  return WEEK_ORDER.filter((day) => sections.some((section) => section.meeting === "scheduled" && section.days.includes(day)));
}
