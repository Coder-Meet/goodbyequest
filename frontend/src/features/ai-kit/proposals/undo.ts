import type { ReplacedSection, Schedule, ScheduleProposal, Section } from "@/domain";
import type { AppliedOutcome } from "../overlay/messageOverlayStore";
import type { ProposalRow } from "./rows";

/**
 * Undo after an apply (spec e, Proposal card: applied state with "Undo" and what it brings back).
 * Each applied change is turned around with the schedule as it was before the apply, so what comes
 * back is the real section the student had, not a copy rebuilt from the proposal:
 * an add is removed, a removal is added back, and a swap swaps back.
 */

function asReplaced(section: Section): ReplacedSection {
  return {
    classNumber: section.classNumber,
    code: section.code,
    instructor: section.instructor,
    days: section.days,
    time: section.time,
    location: section.location,
  };
}

function sectionIn(schedule: Schedule, classNumber: number | null): Section | null {
  return schedule.entries.find((entry) => entry.section.classNumber === classNumber)?.section ?? null;
}

/** The change that takes one applied proposal back out; null when that cannot be done exactly. */
export function reverseOf(proposal: ScheduleProposal, before: Schedule): ScheduleProposal | null {
  const { section } = proposal;
  if (section === null) return null;
  switch (proposal.action) {
    case "add":
      return { ...proposal, action: "remove", replaces: null };
    case "remove": {
      const removed = sectionIn(before, section.classNumber);
      return removed === null ? null : { ...proposal, action: "add", section: removed, replaces: null };
    }
    case "swap": {
      const replaced = sectionIn(before, proposal.replaces?.classNumber ?? null);
      return replaced === null ? null : { ...proposal, action: "swap", section: replaced, replaces: asReplaced(section) };
    }
    case "unknown":
      return null;
  }
}

/**
 * The changes that undo an apply, last first; null when any applied change cannot be turned around,
 * so the card never offers an undo that would only half work.
 */
export function undoPlanOf(rows: readonly ProposalRow[], outcomes: readonly AppliedOutcome[], before: Schedule): ScheduleProposal[] | null {
  const applied = rows.filter((row) => outcomes.some((outcome) => outcome.row === row.index && outcome.outcome === "applied"));
  if (applied.length === 0) return null;
  const reversed = applied.map((row) => reverseOf(row.proposal, before)).reverse();
  return reversed.every((change): change is ScheduleProposal => change !== null) ? reversed : null;
}
