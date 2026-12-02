import { buildingName, extractBuilding, walkingMinutes } from "./catalog/campus";
import type { RawCommute, RawProposal, RawSchedule, RawScheduleSection, RawSection } from "./contract";
import type { DemoDb, ScheduleCourseRow, ScheduleRow } from "./db";

/**
 * How a section got onto a schedule decides its time format: the add endpoint stores the
 * database time (`HH:MM:SS`), apply-changes stores the five-character form (mismatch B6).
 */
type AddedBy = "addCourse" | "applyChanges";

export function snapshotSection(id: number, section: RawSection, addedBy: AddedBy): ScheduleCourseRow {
  const time = (value: string | null) => (value === null || addedBy === "applyChanges" ? value : `${value}:00`);
  return {
    id,
    sectionId: section.id,
    courseId: section.course_id,
    sectionCode: section.section_code,
    professor: section.professor,
    dayPattern: section.day_pattern,
    startTime: time(section.start_time),
    endTime: time(section.end_time),
    location: section.location,
    seatsCurrent: section.seats_current,
    seatsCapacity: section.seats_capacity,
  };
}

const minutesOf = (time: string | null) => {
  const [hours = 0, minutes = 0] = (time ?? "0:0").split(":").map(Number);
  return hours * 60 + minutes;
};

/** First word of the section code, as the backend labels conflicts: "LEC" or, for numeric codes, the number. */
const conflictLabel = (item: RawScheduleSection) => {
  const component = item.section_code?.split(/\s+/)[0] ?? "";
  return component === "" ? item.course_id : `${item.course_id} (${component})`;
};

/** What a meeting needs for the backend's overlap check. */
export type Meeting = Pick<RawScheduleSection, "day_pattern" | "start_time" | "end_time">;

/**
 * The backend's overlap rule: day patterns compared as sets of characters, so "T" and "Th" share
 * "T" (backend defect D2). Returns the shared characters, sorted, or [] when the two do not clash.
 * Without a day pattern there is no clash; a missing time counts as midnight, which never overlaps.
 */
export function clashDays(a: Meeting, b: Meeting): string[] {
  if (!a.day_pattern || !b.day_pattern) return [];
  const daysB = new Set(b.day_pattern);
  const shared = [...new Set(a.day_pattern)].filter((day) => daysB.has(day)).sort();
  const overlaps = minutesOf(a.start_time) < minutesOf(b.end_time) && minutesOf(b.start_time) < minutesOf(a.end_time);
  return overlaps ? shared : [];
}

/** Every clashing pair, in schedule order. */
export function clashingPairs(items: readonly RawScheduleSection[]): [RawScheduleSection, RawScheduleSection, string[]][] {
  return items.flatMap((a, index) =>
    items.slice(index + 1).flatMap((b): [RawScheduleSection, RawScheduleSection, string[]][] => {
      const days = clashDays(a, b);
      return days.length === 0 ? [] : [[a, b, days]];
    }),
  );
}

/** `_detect_conflicts`. A Tuesday-Thursday clash reads "on T,h". */
export function detectConflicts(items: readonly RawScheduleSection[]): string[] {
  const conflicts = clashingPairs(items).map(([a, b, days]) => `${conflictLabel(a)} conflicts with ${conflictLabel(b)} on ${days.join(",")}`);
  return [...new Set(conflicts)];
}

/** `_detect_warnings` derives a component from a code: the first word, or the first three characters of a one-word code. */
const componentOf = (code: string) => (code.includes(" ") ? (code.split(/\s+/)[0] ?? "") : code.slice(0, 3)).toUpperCase();

const COURSE_ID = /[A-Z]{2,6}\s?\d{3}[A-Z]?/g;
const courseIdsIn = (text: string | null) =>
  [...(text ?? "").matchAll(COURSE_ID)].map(([match]) => match.replace(/^([A-Z]+)\s?/, "$1 "));

/**
 * `_detect_warnings`: a missing LEC, TUT, TST or LAB when the term offers one (so it never fires
 * for numeric section codes, backend defect D4), then antirequisite and corequisite pairs.
 * The backend reads antirequisites from a parsed column the API does not expose; the demo parses
 * course ids out of the `antirequisites` text instead.
 */
export function detectWarnings(db: DemoDb, items: readonly RawScheduleSection[], term: string): string[] {
  const warnings: string[] = [];
  const onSchedule = new Map<string, Set<string>>();
  for (const item of items) {
    const components = onSchedule.get(item.course_id) ?? new Set<string>();
    const code = item.section_code?.trim() ?? "";
    if (code !== "") components.add(componentOf(code));
    onSchedule.set(item.course_id, components);
  }
  for (const [courseId, components] of onSchedule) {
    const offered = new Set(
      (db.offering(term, courseId)?.sections ?? []).flatMap((section) => (section.section_code ? [componentOf(section.section_code)] : [])),
    );
    for (const required of ["TUT", "TST", "LAB", "LEC"]) {
      if (offered.has(required) && !components.has(required)) {
        warnings.push(`${courseId}: Missing required ${required} section. Please add it to your schedule.`);
      }
    }
  }
  for (const courseId of onSchedule.keys()) {
    const course = db.course(courseId);
    for (const other of courseIdsIn(course?.antirequisites ?? null)) {
      if (onSchedule.has(other) && other !== courseId && courseId < other) warnings.push(`${courseId} and ${other} are antirequisites.`);
    }
    for (const other of courseIdsIn(course?.corequisites ?? null)) {
      if (!onSchedule.has(other) && other !== courseId) {
        warnings.push(`${other} is a corequisite for ${courseId}, but it is not on your schedule.`);
      }
    }
  }
  return [...new Set(warnings)];
}

const DAY_NAMES: Readonly<Record<string, RawCommute["day"]>> = { M: "Mon", T: "Tue", W: "Wed", Th: "Thu", F: "Fri" };

/** `get_schedule_commutes` reads "Th" as Thursday and skips anything it does not know, "R" included. */
function commuteDays(pattern: string | null): RawCommute["day"][] {
  const days: RawCommute["day"][] = [];
  const text = pattern ?? "";
  for (let index = 0; index < text.length; index += 1) {
    if (text.startsWith("Th", index)) {
      days.push("Thu");
      index += 1;
    } else {
      const day = DAY_NAMES[text.charAt(index)];
      if (day !== undefined) days.push(day);
    }
  }
  return days;
}

/**
 * `get_schedule_commutes`: for each weekday, consecutive sections starting 0 to 30 minutes after
 * the previous one ends, in different known buildings.
 */
export function computeCommutes(items: readonly RawScheduleSection[]): RawCommute[] {
  const byDay = new Map<RawCommute["day"], RawScheduleSection[]>();
  for (const item of items) {
    if (!item.start_time) continue;
    for (const day of commuteDays(item.day_pattern)) byDay.set(day, [...(byDay.get(day) ?? []), item]);
  }
  const commutes: RawCommute[] = [];
  for (const [day, sections] of byDay) {
    const ordered = [...sections].sort((a, b) => (a.start_time ?? "").localeCompare(b.start_time ?? ""));
    ordered.slice(1).forEach((next, index) => {
      const current = ordered[index];
      if (current === undefined || !current.end_time || !next.start_time) return;
      const gap = minutesOf(next.start_time) - minutesOf(current.end_time);
      if (gap < 0 || gap > 30) return;
      const from = extractBuilding(current.location);
      const to = extractBuilding(next.location);
      if (from === null || to === null || from === to) return;
      const minutes = walkingMinutes(from, to);
      commutes.push({
        from_course: current.course_id,
        to_course: next.course_id,
        from_bldg: from,
        from_bldg_name: buildingName(from),
        to_bldg: to,
        to_bldg_name: buildingName(to),
        minutes,
        gap_minutes: gap,
        day,
        warning: minutes !== null && minutes > gap,
      });
    });
  }
  return commutes;
}

/** The schedule's rows as the API lists them: by course id, then in the order they were added. */
export function scheduleItems(db: DemoDb, schedule: ScheduleRow): RawScheduleSection[] {
  return [...schedule.courses]
    .sort((a, b) => a.courseId.localeCompare(b.courseId))
    .map((row) => {
      const course = db.course(row.courseId);
      // Dates are joined live from the schedule's own term (`s.term_code = us.term`, which no row
      // matches when that is null); everything else is the snapshot.
      const live = schedule.term === null ? undefined : db.section(schedule.term, row.courseId, row.sectionId);
      return {
        schedule_course_id: row.id,
        section_id: row.sectionId,
        course_id: row.courseId,
        course_title: course?.title ?? null,
        course_credits: course?.credits ?? null,
        section_code: row.sectionCode,
        professor: row.professor || "TBA",
        day_pattern: row.dayPattern,
        start_time: row.startTime,
        end_time: row.endTime,
        location: row.location || "TBA",
        seats_current: row.seatsCurrent,
        seats_capacity: row.seatsCapacity,
        date_start: live?.date_start ?? null,
        date_end: live?.date_end ?? null,
      };
    });
}

/**
 * Which endpoint builds the `ScheduleResponse`. They differ only for a schedule without a term:
 * the reads (`_get_schedule_response`) check its warnings against the server's default term,
 * apply-changes against the student's saved term first. Schedule AI builds it without warnings
 * and commutes (mismatch C5).
 */
type ScheduleView = "read" | "applyChanges" | "aiAssist";

/** `_total_credits`: each course's credits once (a lecture and its tutorial are one course), null if any is unknown, 0 when empty. */
export function totalCredits(items: readonly RawScheduleSection[]): number | null {
  const perCourse = new Map<string, number | null>();
  for (const item of items) if (!perCourse.has(item.course_id)) perCourse.set(item.course_id, item.course_credits);
  const credits = [...perCourse.values()];
  if (credits.some((value) => value === null)) return null;
  return Math.round(credits.reduce<number>((sum, value) => sum + (value ?? 0), 0) * 100) / 100;
}

export function toRawSchedule(db: DemoDb, schedule: ScheduleRow, view: ScheduleView = "read"): RawSchedule {
  const items = scheduleItems(db, schedule);
  const derived = view !== "aiAssist";
  const term = view === "applyChanges" ? db.accountTerm(schedule.term) : schedule.term || db.catalog.defaultTerm;
  return {
    id: schedule.id,
    name: schedule.name,
    term: schedule.term,
    courses: items,
    total_credits: totalCredits(items),
    conflicts: detectConflicts(items),
    warnings: derived ? detectWarnings(db, items, term) : [],
    commutes: derived ? computeCommutes(items) : [],
  };
}

/** One entry of apply-changes' `applied` list: a refused change says why, as a sentence and a code. */
interface AppliedChange {
  action: string;
  course_id: string;
  success: boolean;
  /** Null when the change was applied: the reworked backend's model sends both keys every time. */
  error: string | null;
  code: string | null;
}

export type ApplyChange = Pick<RawProposal, "action" | "course_id" | "section_id" | "old_section_id">;

/** A change the backend will not write, with its `code` and the sentence it sends (backend 5806acd, `_ChangeRefused`). */
class Refusal {
  constructor(
    readonly code: string,
    readonly message: string,
  ) {}
}

/** "CS 135", "cs135" and " CS  135 " name the same course, as `_course_key` reads them. */
const courseKey = (courseId: string | null) => (courseId ?? "").replace(/\s+/g, "").toUpperCase();

const notInSchedule = (action: string) =>
  new Refusal("not_in_schedule", action === "remove" ? "Not in this schedule." : "The section to replace is not in this schedule.");
const alreadyInSchedule = (action: string) =>
  new Refusal("already_in_schedule", action === "add" ? "Already in this schedule." : "The new section is already in this schedule.");

/** `_check_change`: why a change cannot be applied to the schedule as the changes before it leave it, or null. */
function refusalOf(change: ApplyChange, onSchedule: ReadonlyMap<number, string>, offered: (change: ApplyChange) => boolean): Refusal | null {
  const { action } = change;
  if (action !== "add" && action !== "remove" && action !== "swap") {
    return new Refusal("unknown_action", "Unknown change type. Only add, remove and swap can be applied.");
  }
  if (action === "remove") {
    if (!change.section_id) return new Refusal("missing_section", "No section was given to remove.");
    const stored = onSchedule.get(change.section_id);
    if (stored === undefined) return notInSchedule(action);
    if (stored !== "" && stored !== courseKey(change.course_id)) return new Refusal("not_in_schedule", "That section is in this schedule under a different course.");
    return null;
  }
  if (!change.section_id) return new Refusal("missing_section", action === "add" ? "No section was given to add." : "No new section was given for this swap.");
  if (action === "swap") {
    if (!change.old_section_id) return new Refusal("missing_section", "No section to replace was given for this swap.");
    const replaced = onSchedule.get(change.old_section_id);
    if (replaced === undefined) return notInSchedule(action);
    if (replaced !== "" && replaced !== courseKey(change.course_id)) {
      return new Refusal("not_in_schedule", "The section to replace belongs to a different course in this schedule.");
    }
  }
  if (onSchedule.has(change.section_id)) return alreadyInSchedule(action);
  if (!offered(change)) return new Refusal("term_mismatch", "This section isn't offered in this schedule's term.");
  return null;
}

/**
 * `apply_schedule_changes` as it is live since backend 5806acd: every change is checked first,
 * against the schedule as the changes before it leave it; a refused change writes nothing and says
 * why (`error`, `code`); the rest are written. `failFirstAddition` (the `apply-partial` scenario)
 * makes the first change that adds a section find it gone from the term, as when UW cancels it.
 */
export function applyChanges(
  db: DemoDb,
  schedule: ScheduleRow,
  changes: readonly ApplyChange[],
  { failFirstAddition }: { failFirstAddition: boolean },
): AppliedChange[] {
  const term = db.accountTerm(schedule.term);
  const onSchedule = new Map(schedule.courses.map((row) => [row.sectionId, courseKey(row.courseId)]));
  let additionFailureDue = failFirstAddition;
  const offered = (change: ApplyChange) => {
    if (additionFailureDue) {
      additionFailureDue = false;
      return false;
    }
    return change.section_id !== null && db.section(term, change.course_id, change.section_id) !== undefined;
  };
  const checked = changes.map((change) => {
    const refusal = refusalOf(change, onSchedule, offered);
    if (refusal !== null) return refusal;
    if ((change.action === "add" || change.action === "swap") && change.section_id) onSchedule.set(change.section_id, courseKey(change.course_id));
    if (change.action === "remove" && change.section_id) onSchedule.delete(change.section_id);
    if (change.action === "swap" && change.old_section_id) onSchedule.delete(change.old_section_id);
    return null;
  });
  return changes.map((change, index) => {
    const refusal = checked[index];
    if (refusal !== null && refusal !== undefined) {
      return { action: change.action, course_id: change.course_id, success: false, error: refusal.message, code: refusal.code };
    }
    if ((change.action === "add" || change.action === "swap") && change.section_id) {
      const section = db.section(term, change.course_id, change.section_id);
      if (section !== undefined) schedule.courses.push(snapshotSection(db.nextId("scheduleCourse"), section, "applyChanges"));
    }
    const removed = change.action === "swap" ? change.old_section_id : change.action === "remove" ? change.section_id : null;
    if (removed) schedule.courses = schedule.courses.filter((row) => row.sectionId !== removed);
    return { action: change.action, course_id: change.course_id, success: true, error: null, code: null };
  });
}
