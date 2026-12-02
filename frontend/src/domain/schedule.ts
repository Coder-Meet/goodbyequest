import type { ApiCommute, ApiSchedule } from "@/api/schemas/schedules";
import { formatDayPattern, type Weekday } from "./dayPattern";
import { normalizeSection, type Section, toRawLocation } from "./section";
import { blankToNull } from "./text";

/** One section on a schedule. A course with a lecture and a tutorial has two entries. */
export interface ScheduleEntry {
  /** The schedule row. Removing a section takes the class number, not this. */
  rowId: number;
  courseTitle: string | null;
  credits: number | null;
  /** Seat counts here are a snapshot from when the section was added. */
  section: Section;
}

/** A walk between two back-to-back classes, as the server worked it out. */
export interface Commute {
  fromCourse: string | null;
  toCourse: string | null;
  from: { building: string | null; name: string | null };
  to: { building: string | null; name: string | null };
  /** Walking time. Null when the server does not know this pair of buildings. */
  minutes: number | null;
  /** Time between the two classes. */
  gapMinutes: number;
  day: Weekday | null;
  /** The walk is longer than the gap. */
  exceedsGap: boolean;
}

export interface Schedule {
  id: number;
  name: string;
  /** A term code. Show it through `termLabel`, never as it is. */
  termCode: string | null;
  entries: ScheduleEntry[];
  /**
   * Each course counted once. Null when any course on it has no credits on record, which is every
   * course today: show nothing then, never 0. 0 for an empty schedule.
   */
  totalCredits: number | null;
  /** Server sentences, for example "CS 479 (3) conflicts with MATH 135 (101) on M". */
  conflicts: string[];
  /** Server sentences: missing required section, antirequisites, corequisites. */
  warnings: string[];
  commutes: Commute[];
}

/** Body of POST /api/schedules/{id}/courses. */
export interface ApiScheduleCourseAddRequest {
  section_id: number;
  course_id: string;
  section_code: string | null;
  professor: string | null;
  day_pattern: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  seats_current: number;
  seats_capacity: number;
}

const COMMUTE_DAYS: Readonly<Record<string, Weekday>> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function normalizeCommute(raw: ApiCommute): Commute {
  return {
    fromCourse: blankToNull(raw.from_course),
    toCourse: blankToNull(raw.to_course),
    from: { building: blankToNull(raw.from_bldg), name: blankToNull(raw.from_bldg_name) },
    to: { building: blankToNull(raw.to_bldg), name: blankToNull(raw.to_bldg_name) },
    minutes: raw.minutes,
    gapMinutes: raw.gap_minutes,
    day: COMMUTE_DAYS[raw.day] ?? null,
    exceedsGap: raw.warning,
  };
}

export function normalizeSchedule(raw: ApiSchedule): Schedule {
  return {
    id: raw.id,
    name: raw.name,
    termCode: blankToNull(raw.term),
    entries: raw.courses.map((course) => ({
      rowId: course.schedule_course_id,
      courseTitle: blankToNull(course.course_title),
      credits: course.course_credits,
      section: normalizeSection(course.section_id, course),
    })),
    totalCredits: raw.total_credits,
    conflicts: raw.conflicts,
    warnings: raw.warnings,
    commutes: raw.commutes.map(normalizeCommute),
  };
}

/**
 * The body for adding a section to a schedule (AS-10). Only the two ids decide what is added;
 * the rest is what the backend falls back on where its own copy of the section has gaps. The
 * dates are left out: the backend accepts and discards them.
 */
export function toAddSectionRequest(section: Section): ApiScheduleCourseAddRequest {
  return {
    section_id: section.classNumber,
    course_id: section.courseId,
    section_code: section.code,
    professor: section.instructor,
    day_pattern: formatDayPattern(section.days),
    start_time: section.time?.start ?? null,
    end_time: section.time?.end ?? null,
    location: toRawLocation(section.location),
    seats_current: section.seats.enrolled,
    seats_capacity: section.seats.capacity,
  };
}
