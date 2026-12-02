import { addDays, compareLocalDates, type LocalDate } from "@/domain/dates";
import type { Weekday } from "@/domain/dayPattern";
import type { Section } from "@/domain/section";
import { sectionCode } from "@/features/course-kit";
import { weekdayOf } from "./calendar";
import type { ClassSpan } from "./term";

/**
 * Calendar export (SC-53 to SC-59; BUG-03). One weekly event per section with a meeting time, in
 * Waterloo's time zone, from the section's first class (or the term's) to its last, both included.
 * Written to RFC 5545: CRLF lines folded at 75 octets, text escaped, DTSTAMP on every event, and a
 * VTIMEZONE for America/Toronto so every calendar reads the times as Waterloo times.
 */

const TIME_ZONE = "America/Toronto";

const BYDAY: Readonly<Record<Weekday, string>> = { 0: "SU", 1: "MO", 2: "TU", 3: "WE", 4: "TH", 5: "FR", 6: "SA" };
/** RRULE lists days Monday first, the order UW writes them. */
const BYDAY_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

// Canada's rule since 2007: daylight time from the second Sunday of March to the first Sunday of November.
const VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  `TZID:${TIME_ZONE}`,
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:-0500",
  "TZOFFSETTO:-0400",
  "TZNAME:EDT",
  "DTSTART:20070311T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:-0400",
  "TZOFFSETTO:-0500",
  "TZNAME:EST",
  "DTSTART:20071104T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

/** Backslash, semicolon, comma and line breaks, as TEXT values need (RFC 5545 3.3.11). */
export function escapeText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

const encoder = new TextEncoder();

/** Lines longer than 75 octets continue on the next line after a space, never inside a character. */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let limit = 75;
  for (const character of line) {
    if (encoder.encode(current + character).length > limit) {
      parts.push(current);
      current = "";
      limit = 74; // a continuation line starts with the space
    }
    current += character;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");
const dateValue = (date: LocalDate) => `${pad(date.year, 4)}${pad(date.month)}${pad(date.day)}`;
const clockValue = (time: string) => `${time.replace(":", "")}00`;

/** UTC offset of Waterloo at a moment, in minutes (-240 in summer, -300 in winter). */
function torontoOffsetMinutes(moment: Date): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(moment);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);
  const local = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return Math.round((local - moment.getTime()) / 60_000);
}

/**
 * The end of a date in Waterloo, in UTC: RRULE's UNTIL must be UTC when DTSTART has a time zone
 * (RFC 5545 3.3.10), and the last class of term must still be inside it (SC-55).
 */
function endOfDayUtc(date: LocalDate): string {
  const asIfUtc = Date.UTC(date.year, date.month - 1, date.day, 23, 59, 59);
  const moment = new Date(asIfUtc - torontoOffsetMinutes(new Date(asIfUtc)) * 60_000);
  return `${pad(moment.getUTCFullYear(), 4)}${pad(moment.getUTCMonth() + 1)}${pad(moment.getUTCDate())}T${pad(moment.getUTCHours())}${pad(
    moment.getUTCMinutes(),
  )}${pad(moment.getUTCSeconds())}Z`;
}

const stampOf = (now: Date) =>
  `${pad(now.getUTCFullYear(), 4)}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(
    now.getUTCSeconds(),
  )}Z`;

/** When a section's weekly event starts and ends. */
interface Occurrence {
  /** The first date on or after the start on which the section meets. */
  first: LocalDate;
  last: LocalDate;
  time: { start: string; end: string };
}

/**
 * Null for a section with no meeting time (SC-58), or none of whose days falls between its first
 * and last date. A section without dates uses the term's (SC-57).
 */
function occurrenceOf(section: Section, span: ClassSpan | null): Occurrence | null {
  const { time } = section;
  const dates = section.dates ?? (span === null ? null : { start: span.start, end: span.end });
  if (time === null || dates === null) return null;
  for (let date = dates.start, step = 0; step < 7 && compareLocalDates(date, dates.end) <= 0; date = addDays(date, 1), step += 1) {
    if (section.days.includes(weekdayOf(date))) return { first: date, last: dates.end, time };
  }
  return null;
}

function where(section: Section): string | null {
  switch (section.location.kind) {
    case "room":
      return section.location.buildingName === undefined ? section.location.text : `${section.location.text} (${section.location.buildingName})`;
    case "online":
      return "Online";
    case "tba":
      return null;
  }
}

export interface IcsSection {
  section: Section;
  courseTitle: string | null;
}

export interface IcsInput {
  scheduleId: number;
  scheduleName: string;
  sections: readonly IcsSection[];
  /** The term's class dates, for sections that carry none (SC-57). */
  span: ClassSpan | null;
  /** When the file is made: every event's DTSTAMP. */
  now: Date;
}

/** One VEVENT per section (SC-58): weekly on its days, or a single event for a one-day test. */
function eventLines({ section, courseTitle }: IcsSection, { first, last, time }: Occurrence, { scheduleId, now }: IcsInput): string[] {
  const code = sectionCode(section);
  const details = [courseTitle, section.instructor].filter((part): part is string => part !== null);
  const location = where(section);
  const oneDay = compareLocalDates(first, last) === 0;
  const days = BYDAY_ORDER.filter((day) => section.days.includes(day))
    .map((day) => BYDAY[day])
    .join(",");

  return [
    "BEGIN:VEVENT",
    `UID:${section.classNumber}-${scheduleId}@goodbyequest.com`,
    `DTSTAMP:${stampOf(now)}`,
    `DTSTART;TZID=${TIME_ZONE}:${dateValue(first)}T${clockValue(time.start)}`,
    `DTEND;TZID=${TIME_ZONE}:${dateValue(first)}T${clockValue(time.end)}`,
    ...(oneDay ? [] : [`RRULE:FREQ=WEEKLY;BYDAY=${days};UNTIL=${endOfDayUtc(last)}`]),
    `SUMMARY:${escapeText(`${section.courseId} ${code}`)}`,
    ...(location === null ? [] : [`LOCATION:${escapeText(location)}`]),
    ...(details.length === 0 ? [] : [`DESCRIPTION:${escapeText(`${details.join(" · ")}\nClass ${section.classNumber}`)}`]),
    "END:VEVENT",
  ];
}

/** The sections that make it into the file: those with a meeting time and a date to start on. */
export function exportableSections<T extends { section: Section }>(sections: readonly T[], span: ClassSpan | null): T[] {
  return sections.filter((entry) => occurrenceOf(entry.section, span) !== null);
}

/** The whole file, CRLF line endings. */
export function buildIcs(input: IcsInput): string {
  const events = input.sections.flatMap((entry) => {
    const occurrence = occurrenceOf(entry.section, input.span);
    return occurrence === null ? [] : eventLines(entry, occurrence, input);
  });
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//GoodbyeQuest//Schedule export//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(input.scheduleName)}`,
    `X-WR-TIMEZONE:${TIME_ZONE}`,
    ...VTIMEZONE,
    ...events,
    "END:VCALENDAR",
  ];
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

/** "Plan A.ics" is "Plan_A.ics" (SC-53); characters file systems refuse become "_" too. */
export function icsFileName(scheduleName: string): string {
  const base = scheduleName.trim().replace(/\s+/g, "_").replace(/[\\/:*?"<>|]/g, "_");
  return `${base === "" ? "schedule" : base}.ics`;
}
