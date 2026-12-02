import type { Schedule } from "@/domain";
import { planConflicts, sharedMeetingDays } from "@/features/course-kit";
import type { AppliedOutcome, OverlapNote } from "../overlay/messageOverlayStore";
import { conflictCount, pairKey } from "./fit";
import type { ProposalRow } from "./rows";

/**
 * The new conflicts an apply brought (m.5 apply-conflict), read from the schedule the server sent
 * back, so they are what the Schedule page will show.
 */

/** Each applied section that now overlaps something else in `schedule`, once per row and section it meets. */
export function overlapsAfter(rows: readonly ProposalRow[], outcomes: readonly AppliedOutcome[], schedule: Schedule): OverlapNote[] {
  return rows.flatMap((row) => {
    const section = row.proposal.section;
    const applied = outcomes.some((outcome) => outcome.row === row.index && outcome.outcome === "applied");
    if (!applied || section === null || row.proposal.action === "remove") return [];
    return schedule.entries.flatMap(({ section: other }): OverlapNote[] => {
      if (other.classNumber === section.classNumber || other.time === null) return [];
      const days = sharedMeetingDays(section, other);
      if (days.length === 0) return [];
      return [{ row: row.index, between: [section.classNumber, other.classNumber], other: `${other.courseId} ${other.label}`, days, time: other.time }];
    });
  });
}

/**
 * Each conflicting pair's number in `schedule`, by `pairKey`: the course kit's numbering, which the
 * Schedule page prints, so "02" on the card is "02" on the week (WP-07 request 3, lead ruling 13j).
 */
export function conflictNumbers(schedule: Schedule): ReadonlyMap<string, number> {
  return new Map(planConflicts(schedule.entries.map((entry) => entry.section)).map((conflict) => [pairKey([conflict.a.classNumber, conflict.b.classNumber]), conflict.number]));
}

/** How many new conflicts the notes describe: two applied rows that meet each other are one. */
export function newConflictCount(notes: readonly OverlapNote[]): number {
  return conflictCount(notes.map((note) => note.between));
}

/**
 * The applied rows Undo takes back so that no new conflict is left (spec m.5: "Undo P2" leaves P1 in
 * place). A clash with a section the student already had goes with the row that brought it; for two
 * applied rows that clash with each other, the later one is enough, and none when either goes already.
 */
export function rowsBringingConflicts(notes: readonly OverlapNote[]): Set<number> {
  const rowsByPair = new Map<string, number[]>();
  for (const note of notes) {
    const key = pairKey(note.between);
    rowsByPair.set(key, [...(rowsByPair.get(key) ?? []), note.row]);
  }
  const groups = [...rowsByPair.values()];
  const taken = new Set<number>(groups.filter((group) => group.length === 1).flat());
  for (const group of groups) {
    if (!group.some((row) => taken.has(row))) taken.add(Math.max(...group));
  }
  return taken;
}
