import { addDays, compareLocalDates, type LocalDate, localDateToDate } from "@/domain/dates";
import type { Weekday } from "@/domain/dayPattern";
import type { Section } from "@/domain/section";
import { timeToMinutes } from "@/domain/time";

/** Monday first: the order a clash's days are named in, and the order conflicts are numbered in. */
const WEEK_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];
const DAYS_IN_A_WEEK = 7;

/** Whether some date in both ranges falls on one of `days`. Unknown dates mean the whole term. */
function sharesADate(a: Section["dates"], b: Section["dates"], days: readonly Weekday[]): boolean {
  if (a === null || b === null) return true;
  const start = compareLocalDates(a.start, b.start) >= 0 ? a.start : b.start;
  const end = compareLocalDates(a.end, b.end) <= 0 ? a.end : b.end;
  return firstMatchingDay(start, end, days) !== null;
}

function firstMatchingDay(start: LocalDate, end: LocalDate, days: readonly Weekday[]): LocalDate | null {
  let date = start;
  for (let step = 0; step < DAYS_IN_A_WEEK && compareLocalDates(date, end) <= 0; step += 1) {
    if (days.includes(weekdayOf(date))) return date;
    date = addDays(date, 1);
  }
  return null;
}

/** `Date.getDay()` numbering, which `Weekday` follows. */
const BY_DAY_INDEX: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

function weekdayOf(date: LocalDate): Weekday {
  return BY_DAY_INDEX[localDateToDate(date).getDay()] ?? 0;
}

/**
 * The weekdays on which two sections are in class at the same time, Monday first; empty when they
 * never are. Overlap means minutes overlap (10:00–11:20 and 11:20–12:00 do not) on a shared day,
 * within dates both meet on: a test on Feb 22 clashes with a Monday lecture, not with a section
 * that ended in January. Sections without a set time never clash.
 */
export function sharedMeetingDays(a: Section, b: Section): Weekday[] {
  if (a.time === null || b.time === null) return [];
  const overlaps =
    timeToMinutes(a.time.start) < timeToMinutes(b.time.end) && timeToMinutes(b.time.start) < timeToMinutes(a.time.end);
  if (!overlaps) return [];
  const days = WEEK_ORDER.filter((day) => a.days.includes(day) && b.days.includes(day));
  return days.length > 0 && sharesADate(a.dates, b.dates, days) ? days : [];
}

export interface Clash {
  /** The planned section it meets with. */
  other: Section;
  /** When, Monday first. */
  days: Weekday[];
}

/**
 * What a section not yet in a plan would clash with there (DESIGN-SPEC m.2). A second section of a
 * planned course of the same type is a swap, not a clash, and is left out, as is the section itself.
 */
export function clashesWith(section: Section, plan: readonly Section[]): Clash[] {
  return plan.flatMap((other) => {
    if (other.classNumber === section.classNumber) return [];
    if (other.courseId === section.courseId && other.type !== null && other.type === section.type) return [];
    const days = sharedMeetingDays(section, other);
    return days.length > 0 ? [{ other, days }] : [];
  });
}

export interface PlanConflict {
  /** 1, 2, 3 …, printed as "01". */
  number: number;
  a: Section;
  b: Section;
  days: Weekday[];
}

const startOf = (section: Section) => (section.time === null ? 0 : timeToMinutes(section.time.start));

/**
 * The overlapping pairs inside one plan, numbered in the order a week reads: by the first shared day
 * (Monday first), then by the earlier start, then by class number. The Schedule page numbers its
 * conflicts with this same function, so "01" means the same pair everywhere.
 */
export function planConflicts(plan: readonly Section[]): PlanConflict[] {
  const pairs: Omit<PlanConflict, "number">[] = [];
  plan.forEach((a, index) => {
    for (const b of plan.slice(index + 1)) {
      if (a.classNumber === b.classNumber) continue;
      const days = sharedMeetingDays(a, b);
      if (days.length > 0) pairs.push(a.classNumber < b.classNumber ? { a, b, days } : { a: b, b: a, days });
    }
  });
  const firstDay = (pair: Omit<PlanConflict, "number">) => WEEK_ORDER.indexOf(pair.days[0] ?? 1);
  return pairs
    .sort(
      (x, y) =>
        firstDay(x) - firstDay(y) ||
        Math.min(startOf(x.a), startOf(x.b)) - Math.min(startOf(y.a), startOf(y.b)) ||
        x.a.classNumber - y.a.classNumber ||
        x.b.classNumber - y.b.classNumber,
    )
    .map((pair, index) => ({ ...pair, number: index + 1 }));
}

export interface ConflictForSection {
  number: number;
  other: Section;
  days: Weekday[];
}

/** The plan's first numbered conflict that involves this section, from its side. */
export function conflictFor(classNumber: number, conflicts: readonly PlanConflict[]): ConflictForSection | null {
  const conflict = conflicts.find((candidate) => candidate.a.classNumber === classNumber || candidate.b.classNumber === classNumber);
  if (conflict === undefined) return null;
  return { number: conflict.number, other: conflict.a.classNumber === classNumber ? conflict.b : conflict.a, days: conflict.days };
}
