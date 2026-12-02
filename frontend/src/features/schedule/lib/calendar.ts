import { addDays, compareLocalDates, type LocalDate } from "@/domain/dates";
import type { Weekday } from "@/domain/dayPattern";

/** The three ways to look at a schedule (SC-16). */
export type ViewMode = "day" | "week" | "month";

/** Monday first, as UW's timetable and the design draw a week. */
export const WEEK_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

const BY_INDEX: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const MS_PER_DAY = 86_400_000;

const utcOf = (date: LocalDate) => Date.UTC(date.year, date.month - 1, date.day);

/** The weekday a calendar date falls on, whatever the browser's time zone. */
export function weekdayOf(date: LocalDate): Weekday {
  return BY_INDEX[new Date(utcOf(date)).getUTCDay()] ?? 0;
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((utcOf(to) - utcOf(from)) / MS_PER_DAY);
}

export function sameDate(a: LocalDate, b: LocalDate): boolean {
  return compareLocalDates(a, b) === 0;
}

/** Inclusive at both ends. */
export function isWithin(date: LocalDate, start: LocalDate, end: LocalDate): boolean {
  return compareLocalDates(date, start) >= 0 && compareLocalDates(date, end) <= 0;
}

/** The Monday of the week a date is in. */
export function mondayOf(date: LocalDate): LocalDate {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

/** The dates of `days` in the week `date` is in, Monday first. */
export function weekDates(date: LocalDate, days: readonly Weekday[]): LocalDate[] {
  const monday = mondayOf(date);
  return WEEK_ORDER.filter((day) => days.includes(day)).map((day) => addDays(monday, (day + 6) % 7));
}

/** The weeks a month view shows: Monday to Sunday, from the week of the 1st to the week of the last day. */
export function monthWeeks(date: LocalDate): LocalDate[][] {
  const first = { year: date.year, month: date.month, day: 1 };
  const last = addDays({ year: date.month === 12 ? date.year + 1 : date.year, month: date.month === 12 ? 1 : date.month + 1, day: 1 }, -1);
  const weeks: LocalDate[][] = [];
  for (let monday = mondayOf(first); compareLocalDates(monday, last) <= 0; monday = addDays(monday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addDays(monday, index)));
  }
  return weeks;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** One step back or forward: a day, a week or a month (the same day of the month, or its last day). */
export function shiftDate(date: LocalDate, view: ViewMode, step: 1 | -1): LocalDate {
  switch (view) {
    case "day":
      return addDays(date, step);
    case "week":
      return addDays(date, 7 * step);
    case "month": {
      const index = date.year * 12 + (date.month - 1) + step;
      const year = Math.floor(index / 12);
      const month = (index % 12) + 1;
      return { year, month, day: Math.min(date.day, daysInMonth(year, month)) };
    }
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const DAY_NAMES: Readonly<Record<Weekday, string>> = { 0: "Sun", 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat" };
const LONG_DAY_NAMES: Readonly<Record<Weekday, string>> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

const shortMonth = (date: LocalDate) => MONTHS[date.month - 1] ?? "";
export const dayName = (day: Weekday) => DAY_NAMES[day];
export const longDayName = (day: Weekday) => LONG_DAY_NAMES[day];

/** "Jan 11". */
export const monthDay = (date: LocalDate) => `${shortMonth(date)} ${date.day}`;

/**
 * The calendar bar's label (DESIGN-SPEC f, Schedule): "Mon Jan 11, 2027" for a day, the visible
 * days of a week ("Jan 11 – 15, 2027", "Jan 29 – Feb 2, 2027", "Dec 28, 2026 – Jan 1, 2027"), and
 * "January 2027" for a month.
 */
export function rangeLabel(view: ViewMode, date: LocalDate, visible: readonly LocalDate[]): string {
  switch (view) {
    case "day":
      return `${dayName(weekdayOf(date))} ${monthDay(date)}, ${date.year}`;
    case "month":
      return `${MONTH_NAMES[date.month - 1] ?? ""} ${date.year}`;
    case "week": {
      const first = visible[0] ?? date;
      const last = visible[visible.length - 1] ?? first;
      if (first.year !== last.year) return `${monthDay(first)}, ${first.year} – ${monthDay(last)}, ${last.year}`;
      if (first.month !== last.month) return `${monthDay(first)} – ${monthDay(last)}, ${last.year}`;
      if (first.day === last.day) return `${monthDay(first)}, ${first.year}`;
      return `${monthDay(first)} – ${last.day}, ${last.year}`;
    }
  }
}
