import type { SeatStatus } from "@/domain/seats";
import { timeToMinutes } from "@/domain/time";
import type { PrintedSection } from "./snapshot";

/**
 * The geometry and wording of the weeks the landing page draws: which blocks a plan makes, where
 * they sit, which overlap, and what each block says to a screen reader. Pure, so the page's claims
 * ("one conflict", "no conflicts" after the swap) are checked against the data in tests.
 */

/** Monday to Friday: the five columns every week on the page has. */
export const WEEKDAYS = [1, 2, 3, 4, 5] as const;
export type WeekdayColumn = (typeof WEEKDAYS)[number];

const DAY_NAMES: Readonly<Record<WeekdayColumn, string>> = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri" };

export const dayName = (day: WeekdayColumn): string => DAY_NAMES[day];

const isWeekdayColumn = (day: number): day is WeekdayColumn => day >= 1 && day <= 5;

/** One block: a section on one of the days it meets, in minutes since midnight. */
export interface Meeting {
  section: PrintedSection;
  day: WeekdayColumn;
  start: number;
  end: number;
}

/** A block per weekday each timed section meets, in plan order. */
export function meetingsOf(sections: readonly PrintedSection[]): Meeting[] {
  return sections.flatMap((section) => {
    if (section.time === null) return [];
    const start = timeToMinutes(section.time.start);
    const end = timeToMinutes(section.time.end);
    return section.days.filter(isWeekdayColumn).map((day) => ({ section, day, start, end }));
  });
}

/** Sections with no meeting time sit on a shelf under the grid, never in a made-up slot. */
export function withoutTime(sections: readonly PrintedSection[]): PrintedSection[] {
  return sections.filter((section) => section.time === null);
}

/** Two blocks on the same day whose times overlap, and the overlap itself. `first` is drawn on the left. */
export interface Conflict {
  first: Meeting;
  second: Meeting;
  day: WeekdayColumn;
  start: number;
  end: number;
}

export function conflictsOf(sections: readonly PrintedSection[]): Conflict[] {
  const meetings = meetingsOf(sections);
  return meetings.flatMap((first, index) =>
    meetings
      .slice(index + 1)
      .filter((second) => second.day === first.day && second.start < first.end && first.start < second.end)
      .map((second) => ({
        first,
        second,
        day: first.day,
        start: Math.max(first.start, second.start),
        end: Math.min(first.end, second.end),
      })),
  );
}

/** 630 → "10:30". */
export function clock(minutes: number): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** 600 and 680 → "10:00–11:20": an en dash and no spaces (DESIGN-SPEC d.1). */
export const timeRange = (start: number, end: number): string => `${clock(start)}–${clock(end)}`;

/** The word a status mark stands for, as the status badge prints it. */
export const SEAT_WORD: Readonly<Record<SeatStatus, string>> = {
  open: "Open",
  nearlyFull: "Nearly full",
  full: "Full",
  unknown: "Seats N/A",
};

/** "CS 479 LEC 001" */
export const sectionName = (section: PrintedSection): string => `${section.courseId} ${section.label}`;

/** "68 of 68 seats taken, full" */
export function seatPhrase({ seats }: PrintedSection): string {
  return `${seats.enrolled} of ${seats.capacity} seats taken, ${SEAT_WORD[seats.status].toLowerCase()}`;
}

/** A block's full name (DESIGN-SPEC j): "CS 479 LEC 001, Mon 10:00 to 11:20, 68 of 68 seats taken, full". */
export function meetingLabel({ section, day, start, end }: Meeting): string {
  return `${sectionName(section)}, ${dayName(day)} ${clock(start)} to ${clock(end)}, ${seatPhrase(section)}`;
}

/** Where a block sits: hours from the top of a week that starts at `fromHour`. */
export function hoursFrom(minutes: number, fromHour: number): number {
  return (minutes - fromHour * 60) / 60;
}
