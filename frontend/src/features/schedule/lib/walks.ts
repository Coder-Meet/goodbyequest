import type { Weekday } from "@/domain/dayPattern";
import type { Commute } from "@/domain/schedule";
import type { Section } from "@/domain/section";
import { type Meeting, meetingsOf, shareADateOn } from "./blocks";
import { WEEK_ORDER } from "./calendar";

/** A walk this short or shorter is comfortable, then tight, then long (SC-44). */
const COMFORTABLE_MINUTES = 9;
const TIGHT_MINUTES = 14;
/** Classes further apart than this are not back to back. */
export const BACK_TO_BACK_MINUTES = 30;

export type WalkLevel = "comfortable" | "tight" | "long" | "unknown";

/** Two classes with at most 30 minutes between them, and the walk from one to the other. */
export interface Walk {
  from: Section;
  to: Section;
  /** The days this pair is back to back, Monday first. */
  days: Weekday[];
  gapMinutes: number;
  /** Null when no one knows: rooms not posted, or a pair of buildings the server has no time for. */
  minutes: number | null;
  /** The building both classes are in ("MC"), when they share one: no walk outside. */
  sameBuilding: string | null;
  level: WalkLevel;
  /** The walk takes longer than the gap. */
  tooLong: boolean;
}

export function walkLevel(minutes: number | null): WalkLevel {
  if (minutes === null) return "unknown";
  if (minutes <= COMFORTABLE_MINUTES) return "comfortable";
  return minutes <= TIGHT_MINUTES ? "tight" : "long";
}

/** The backend's building pattern (`_BLDG_RE` in campus_graph.py): "MC 4058" is in MC, "E7 5343" in E7. */
const BUILDING = /^([A-Z]{1,5}[0-9]?)(?:\s+\d|$)/;

/**
 * A room's building: the one the server names, else read from the room as the server reads it. A
 * schedule's sections come without a building (only the course pages send one), and the server
 * times no walk inside one building, so without this a walk to the next floor read "? min".
 */
function buildingOf(section: Section): string | null {
  if (section.location.kind !== "room") return null;
  return section.location.building?.toUpperCase() ?? BUILDING.exec(section.location.text.trim().toUpperCase())?.[1] ?? null;
}

/**
 * The walk between two sections on a day: none inside one building, the server's time for a pair
 * of buildings it knows, otherwise unknown. Online sections need no walk and never pair up.
 */
function walkMinutes(from: Section, to: Section, day: Weekday, commutes: readonly Commute[]): { minutes: number | null; sameBuilding: string | null; tooLong: boolean | null } {
  const a = buildingOf(from);
  if (a !== null && a === buildingOf(to)) return { minutes: 0, sameBuilding: a, tooLong: false };
  const commute = commutes.find((candidate) => candidate.day === day && candidate.fromCourse === from.courseId && candidate.toCourse === to.courseId);
  if (commute !== undefined) return { minutes: commute.minutes, sameBuilding: null, tooLong: commute.exceedsGap };
  return { minutes: null, sameBuilding: null, tooLong: null };
}

/**
 * Back-to-back classes (SC-44): on each day, a class that starts 0 to 30 minutes after the one
 * before it ends, when both meet on that day within shared dates. One row per pair of sections,
 * with the days it happens; the time comes from the server's walks (`commutes`), which only cover
 * rooms it knows.
 */
export function backToBackWalks(sections: readonly Section[], commutes: readonly Commute[]): Walk[] {
  const inPerson = sections.filter((section) => section.location.kind !== "online");
  const meetings = inPerson.flatMap(meetingsOf);
  const walks = new Map<string, Walk>();

  for (const day of WEEK_ORDER) {
    const today = meetings.filter((meeting) => meeting.day === day).sort((a, b) => a.start - b.start || a.end - b.end);
    for (const meeting of today) {
      // The class that ends last before this one starts, among those sharing a date with it on this day.
      const before = today
        .filter((other) => other !== meeting && other.end <= meeting.start && meeting.start - other.end <= BACK_TO_BACK_MINUTES)
        .filter((other) => shareADateOn(other.section, meeting.section, day))
        .sort((a, b) => b.end - a.end)[0];
      if (before === undefined || inClassBetween(today, before, meeting)) continue;
      const gapMinutes = meeting.start - before.end;
      const key = `${before.section.classNumber}>${meeting.section.classNumber}:${gapMinutes}`;
      const { minutes, sameBuilding, tooLong } = walkMinutes(before.section, meeting.section, day, commutes);
      const known = walks.get(key);
      if (known !== undefined) {
        known.days.push(day);
        continue;
      }
      walks.set(key, {
        from: before.section,
        to: meeting.section,
        days: [day],
        gapMinutes,
        minutes,
        sameBuilding,
        level: walkLevel(minutes),
        tooLong: tooLong ?? (minutes !== null && minutes > gapMinutes),
      });
    }
  }
  return [...walks.values()].sort(
    (a, b) => WEEK_ORDER.indexOf(a.days[0] ?? 1) - WEEK_ORDER.indexOf(b.days[0] ?? 1) || startOf(a.from) - startOf(b.from),
  );
}

const startOf = (section: Section) => meetingsOf(section)[0]?.start ?? 0;

/** Whether the student is in a third class between the two (an overlapping one): then there is no walk between them. */
function inClassBetween(today: readonly Meeting[], before: Meeting, after: Meeting): boolean {
  return today.some((other) => other !== before && other !== after && other.start < after.start && other.end > before.end);
}
