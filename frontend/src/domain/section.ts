import { compareLocalDates, type LocalDate, parseLocalDate } from "./dates";
import { parseDayPattern, type Weekday } from "./dayPattern";
import { cleanLocation, type SectionLocation } from "./location";
import { type Seats, toSeats } from "./seats";
import { blankToNull, personName } from "./text";
import { parseTime, timeToMinutes } from "./time";

export type SectionType = "LEC" | "TUT" | "LAB" | "TST" | "SEM" | "OTHER";

/**
 * What is known about when a section meets:
 * - `scheduled`: days and a time, so it can be drawn on a calendar;
 * - `daysOnly`: days are posted but the time is not ("time TBA");
 * - `online`: no meeting, and the location says it is online;
 * - `unscheduled`: no meeting posted.
 */
export type MeetingKind = "scheduled" | "daysOnly" | "online" | "unscheduled";

/** One section, in the single shape every page uses, whichever endpoint it came from. */
export interface Section {
  /** The Quest class number. The only safe key: a section code can repeat within a course. */
  classNumber: number;
  courseId: string;
  /** As posted: "LEC 001" or just "101". */
  code: string | null;
  /** Null when the data gives a section number only, which says nothing about the type. */
  type: SectionType | null;
  /** "LEC 001" or "Sec 101". */
  label: string;
  /** Null when nobody is posted ("TBA" and "" both mean that). Can list several names. */
  instructor: string | null;
  /** Empty when none are posted. */
  days: Weekday[];
  /** "HH:MM" on a 24-hour clock. */
  time: { start: string; end: string } | null;
  meeting: MeetingKind;
  location: SectionLocation;
  /** First and last meeting date. Null for most current sections: the dates are not posted yet. */
  dates: { start: LocalDate; end: LocalDate } | null;
  seats: Seats;
}

/**
 * The fields every section-carrying payload shares: the course endpoints' sections, a schedule's
 * courses, watchlist items and AI proposals. They differ only in what the class number is called
 * and in which of the optional fields they include.
 */
export interface RawSectionFields {
  course_id: string;
  section_code: string | null;
  professor: string | null;
  day_pattern: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  seats_current: number;
  seats_capacity: number;
  building?: string | null;
  building_name?: string | null;
  date_start?: string | null;
  date_end?: string | null;
}

const NAMED_TYPES: ReadonlySet<string> = new Set(["LEC", "TUT", "LAB", "TST", "SEM"]);

function isNamedType(prefix: string): prefix is Exclude<SectionType, "OTHER"> {
  return NAMED_TYPES.has(prefix);
}

/**
 * The type is the word a section code starts with ("LEC 001"). For most current sections the
 * code is only a number ("101"), and the API's `component` field just repeats it, so there is
 * no type to show and none is invented.
 */
function sectionType(code: string | null): SectionType | null {
  const prefix = code === null ? undefined : /^[A-Za-z]+/.exec(code)?.[0]?.toUpperCase();
  if (prefix === undefined) return null;
  return isNamedType(prefix) ? prefix : "OTHER";
}

function sectionLabel(code: string | null, type: SectionType | null, classNumber: number): string {
  if (code === null) return `Class ${classNumber}`;
  return type === null ? `Sec ${code}` : code;
}

/** A meeting's time, only when both ends are known and it ends after it starts (never a made-up range). */
export function meetingTime(start: string | null, end: string | null): Section["time"] {
  const startTime = parseTime(start);
  const endTime = parseTime(end);
  if (startTime === null || endTime === null) return null;
  return timeToMinutes(endTime) > timeToMinutes(startTime) ? { start: startTime, end: endTime } : null;
}

function meetingDates(start: string | null | undefined, end: string | null | undefined): Section["dates"] {
  const startDate = parseLocalDate(start);
  const endDate = parseLocalDate(end);
  if (startDate === null || endDate === null) return null;
  return compareLocalDates(startDate, endDate) <= 0 ? { start: startDate, end: endDate } : null;
}

function meetingKind(days: Weekday[], time: Section["time"], location: SectionLocation): MeetingKind {
  if (days.length > 0) return time === null ? "daysOnly" : "scheduled";
  return location.kind === "online" ? "online" : "unscheduled";
}

/**
 * The backend's spelling of a location, for the fallback fields of the add and apply requests.
 * An unposted room is sent as nothing, so it never overwrites what the server knows.
 */
export function toRawLocation(location: SectionLocation): string | null {
  switch (location.kind) {
    case "room":
      return location.text;
    case "online":
      return "ONLN ONLINE";
    case "tba":
      return null;
  }
}

/** Converts any section-carrying payload into the view model. `classNumber` is its `id` or `section_id`. */
export function normalizeSection(classNumber: number, raw: RawSectionFields): Section {
  const code = blankToNull(raw.section_code);
  const type = sectionType(code);
  const days = parseDayPattern(raw.day_pattern);
  const time = meetingTime(raw.start_time, raw.end_time);
  const location = cleanLocation(raw.location, raw.building, raw.building_name);

  return {
    classNumber,
    courseId: raw.course_id,
    code,
    type,
    label: sectionLabel(code, type, classNumber),
    instructor: personName(raw.professor),
    days,
    time,
    meeting: meetingKind(days, time, location),
    location,
    dates: meetingDates(raw.date_start, raw.date_end),
    seats: toSeats(raw.seats_current, raw.seats_capacity),
  };
}
