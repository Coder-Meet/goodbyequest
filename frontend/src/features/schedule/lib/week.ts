import type { LocalDate } from "@/domain/dates";
import type { Section } from "@/domain/section";
import type { PlanConflict } from "@/features/course-kit";
import { meetingsOnDate } from "./blocks";
import { type Placement, placeSideBySide } from "./layout";

/** A proposal the AI has not had applied yet, drawn on the week as a dashed block with its P-number. */
export interface ProposedSection {
  section: Section;
  /** P1 is 1. */
  number: number;
  /** For a swap, the class number of the section it takes out. */
  replaces: number | null;
}

export type HatchSide = "l" | "r" | "lr";

/** One block of a day column. Minutes since midnight. */
export interface DayBlock {
  key: string;
  section: Section;
  start: number;
  end: number;
  placement: Placement;
  /** The first numbered conflict this block is in on this date, and the edges that touch its other half. */
  conflict: { number: number; hatch: HatchSide } | null;
  /** Set on a proposed block. */
  proposal: number | null;
}

/** The numbered tag of a conflict, where its two blocks meet: `left` is a fraction of the column's width. */
export interface ConflictMark {
  number: number;
  start: number;
  left: number;
}

export interface DayColumn {
  date: LocalDate;
  blocks: DayBlock[];
  marks: ConflictMark[];
  /** Conflict numbers on this date, for the day's head ("1 conflict"). */
  conflicts: number[];
}

const meetsTogether = (a: DayBlock, b: DayBlock) => a.start < b.end && b.start < a.end;

/**
 * What a day column draws (SC-19, SC-23, SC-27, SC-28): the date's meetings and the proposals that
 * would meet then, side by side where they overlap; the plan's numbered conflicts marked on the two
 * blocks of each (ring, hatch on the shared edge, the tag), never on a proposal (SC-21: a test is
 * dashed, a conflict is red; they never look alike).
 */
export function dayColumn(date: LocalDate, sections: readonly Section[], proposals: readonly ProposedSection[], conflicts: readonly PlanConflict[]): DayColumn {
  const planned = meetingsOnDate(sections, date).map((meeting) => ({ ...meeting, proposal: null }));
  const proposed = proposals.flatMap(({ section, number }) => meetingsOnDate([section], date).map((meeting) => ({ ...meeting, proposal: number })));
  const meetings = [...planned, ...proposed];
  const placements = placeSideBySide(meetings);

  const blocks: DayBlock[] = meetings.map((meeting, index) => ({
    key: `${meeting.proposal === null ? "s" : `p${meeting.proposal}`}-${meeting.section.classNumber}-${meeting.day}`,
    section: meeting.section,
    start: meeting.start,
    end: meeting.end,
    placement: placements[index] ?? { column: 0, columns: 1 },
    conflict: null,
    proposal: meeting.proposal,
  }));

  const marks: ConflictMark[] = [];
  const numbers = new Set<number>();
  const plannedBlock = (classNumber: number) => blocks.find((block) => block.proposal === null && block.section.classNumber === classNumber);
  for (const conflict of conflicts) {
    const a = plannedBlock(conflict.a.classNumber);
    const b = plannedBlock(conflict.b.classNumber);
    if (a === undefined || b === undefined || !meetsTogether(a, b)) continue;
    numbers.add(conflict.number);
    const [left, right] = a.placement.column <= b.placement.column ? [a, b] : [b, a];
    markHalf(left, conflict.number, "r");
    markHalf(right, conflict.number, "l");
    marks.push({ number: conflict.number, start: Math.max(a.start, b.start), left: right.placement.column / right.placement.columns });
  }
  return { date, blocks, marks, conflicts: [...numbers].sort((x, y) => x - y) };
}

/** Rings a block and hatches the edge that faces its other half; a block between two halves gets both edges. */
function markHalf(block: DayBlock, number: number, side: "l" | "r"): void {
  const previous = block.conflict;
  block.conflict = { number: previous?.number ?? number, hatch: previous === null || previous.hatch === side ? side : "lr" };
}
