import type { Schedule, Section, Weekday } from "@/domain";
import { sharedMeetingDays } from "@/features/course-kit";
import { type ProposalRow, skipReasonOf } from "./rows";
import { replacedLabel } from "./words";

/**
 * Whether a proposed section fits the target schedule, checked in the browser from real times
 * (spec m.2: same weekday and overlapping minutes; m.9: no backend needed), against the schedule
 * and against the card's other proposals, since Apply sends them together. The clash rule is the
 * course kit's (`sharedMeetingDays`), so the card, the section rows and the Schedule page agree. A second section of a
 * planned course of the same type is a swap waiting to happen, not a clash; the card's duplicate
 * note says so instead.
 */

export interface Overlap {
  /** The section it meets at the same time. */
  section: Section;
  /** The days both meet. */
  days: Weekday[];
  /** The P-number of the card's proposal that brings `section`; null when the schedule has it already. */
  proposal: number | null;
}

export type Fit =
  | { kind: "fits"; section: Section }
  | { kind: "clashes"; section: Section; overlaps: Overlap[] }
  /** No posted days and time, so there is nothing to check. */
  | { kind: "unknown" };

/**
 * One conflict per pair of sections, whichever of the two names it: two applied changes that meet
 * each other are one conflict, as the Schedule page counts it, not one for each side.
 */
export function conflictCount(pairs: readonly (readonly [number, number])[]): number {
  return new Set(pairs.map(pairKey)).size;
}

/** The same key for a pair of class numbers in either order. */
export function pairKey([a, b]: readonly [number, number]): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** Same course and the same known type: a second lecture, not a clash. */
function sameCourseAndType(section: Section, other: Section): boolean {
  return other.courseId === section.courseId && section.type !== null && other.type === section.type;
}

/** The sections the card's other rows would put in the schedule, with their P-numbers. */
function proposedBesides(row: ProposalRow, rows: readonly ProposalRow[]): { section: Section; proposal: number }[] {
  return rows.flatMap((other) => {
    const { action, section } = other.proposal;
    if (other.index === row.index || skipReasonOf(other.proposal) !== null || section === null) return [];
    return action === "add" || action === "swap" ? [{ section, proposal: other.number }] : [];
  });
}

/**
 * The fit of an add or a swap among `rows` (the card's rows, this one included); null for a removal
 * or a change the card will not send.
 */
export function fitOf(row: ProposalRow, schedule: Schedule, rows: readonly ProposalRow[]): Fit | null {
  const { action, section, replaces } = row.proposal;
  if ((action !== "add" && action !== "swap") || section === null || skipReasonOf(row.proposal) !== null) return null;
  if (section.time === null || section.days.length === 0) return { kind: "unknown" };
  const replacedClass = action === "swap" ? (replaces?.classNumber ?? null) : null;
  const candidates = [
    ...schedule.entries.filter((entry) => entry.section.classNumber !== replacedClass).map((entry) => ({ section: entry.section, proposal: null })),
    ...proposedBesides(row, rows),
  ];
  const overlaps = candidates.flatMap((candidate): Overlap[] => {
    const other = candidate.section;
    if (other.classNumber === section.classNumber || sameCourseAndType(section, other)) return [];
    const days = sharedMeetingDays(section, other);
    return days.length === 0 ? [] : [{ ...candidate, days }];
  });
  return overlaps.length === 0 ? { kind: "fits", section } : { kind: "clashes", section, overlaps };
}

/** The new conflicts applying the card would bring, counted once per pair of sections (see `conflictCount`). */
export function pendingConflictCount(fits: Iterable<Fit | null>): number {
  return conflictCount(
    [...fits].flatMap((fit) =>
      fit?.kind === "clashes" ? fit.overlaps.map((overlap): [number, number] => [fit.section.classNumber, overlap.section.classNumber]) : [],
    ),
  );
}

/** For each course the card adds to, the sections of the same type the schedule already has. */
export interface Duplicate {
  courseId: string;
  existing: Section[];
  added: Section[];
}

/** Adds that would leave the schedule with two sections of one type of a course (spec m.2). */
export function duplicatesOf(rows: readonly ProposalRow[], schedule: Schedule): Duplicate[] {
  const byCourse = new Map<string, Duplicate>();
  for (const { proposal } of rows) {
    const added = proposal.section;
    if (proposal.action !== "add" || added === null) continue;
    const existing = schedule.entries
      .map((entry) => entry.section)
      .filter((section) => section.classNumber !== added.classNumber && sameCourseAndType(added, section));
    if (existing.length === 0) continue;
    const duplicate = byCourse.get(added.courseId) ?? { courseId: added.courseId, existing: [], added: [] };
    for (const section of existing) {
      if (!duplicate.existing.some((known) => known.classNumber === section.classNumber)) duplicate.existing.push(section);
    }
    duplicate.added.push(added);
    byCourse.set(added.courseId, duplicate);
  }
  return [...byCourse.values()];
}

/**
 * The code of the section a swap takes out, when the schedule shows it full as well ("LEC 003", for
 * "Full too, like LEC 003."); null for anything else.
 */
export function fullReplacedLabel(row: ProposalRow, schedule: Schedule): string | null {
  const { action, replaces } = row.proposal;
  if (action !== "swap" || replaces === null) return null;
  const replaced = schedule.entries.find((entry) => entry.section.classNumber === replaces.classNumber)?.section ?? null;
  return replaced?.seats.status === "full" ? replacedLabel(replaces) : null;
}
