import type { ReplacedSection, ScheduleProposal, Section, SectionLocation, SectionType } from "@/domain";
import { formatDays, formatTimeRange } from "@/lib/format";

/**
 * How a proposal reads on the card (spec e, Proposal card; PC-05 to PC-08): the action word, the
 * change in codes ("CS 341 LEC 001 → LEC 003"), when it meets, and the details behind "Details".
 */

export type ApplicableAction = "add" | "remove" | "swap";

export const ACTION_WORD: Record<ApplicableAction, string> = { add: "Add", remove: "Remove", swap: "Swap" };
export const DONE_WORD: Record<ApplicableAction, string> = { add: "Added", remove: "Removed", swap: "Swapped" };

const TYPE_WORD: Record<SectionType, string | null> = { LEC: "Lecture", TUT: "Tutorial", LAB: "Lab", SEM: "Seminar", TST: "Test", OTHER: null };

const TYPE_PLURAL: Record<SectionType, string> = { LEC: "lectures", TUT: "tutorials", LAB: "labs", SEM: "seminars", TST: "tests", OTHER: "sections" };

/** "Lecture", or null when the data does not say. */
export function typeWord(type: SectionType | null): string | null {
  return type === null ? null : TYPE_WORD[type];
}

/** "lectures"; "sections" when the data does not say which type. */
export function typePlural(type: SectionType | null): string {
  return type === null ? "sections" : TYPE_PLURAL[type];
}

/** A replaced section's code as printed: "TUT 101", or "Sec 101" for a bare number (old data). */
export function replacedLabel(replaced: ReplacedSection | null): string | null {
  if (replaced === null) return null;
  if (replaced.code !== null) return /^\d+$/.test(replaced.code) ? `Sec ${replaced.code}` : replaced.code;
  return replaced.classNumber === null ? null : `Class ${replaced.classNumber}`;
}

/** The change in codes: "CS 341 LEC 003", "CS 341 LEC 001 → LEC 003" (old section unknown: "current section"). */
export function changeText(proposal: ScheduleProposal): string {
  const label = proposal.section?.label ?? null;
  const added = label === null ? proposal.courseId : `${proposal.courseId} ${label}`;
  if (proposal.action !== "swap") return added;
  return `${proposal.courseId} ${replacedLabel(proposal.replaces) ?? "current section"} → ${label ?? "another section"}`;
}

/** When a section meets, in words and a time range: "Tue Thu" and "13:00–14:20". */
export function meetingParts(section: Pick<Section, "days" | "time" | "meeting">): { days: string; time: string | null } {
  const days = formatDays(section.days);
  switch (section.meeting) {
    case "scheduled":
      return { days, time: section.time === null ? null : formatTimeRange(section.time.start, section.time.end) };
    case "daysOnly":
      return { days: `${days}, time not posted`, time: null };
    case "online":
      return { days: "Online", time: null };
    case "unscheduled":
      return { days: "Time not posted", time: null };
  }
}

/** The days and time of a replaced section, when the AI gave them: "Tue Thu 10:00–11:20". */
export function replacedMeeting(replaced: ReplacedSection): { days: string; time: string | null } | null {
  if (replaced.days.length === 0 && replaced.time === null) return null;
  return { days: formatDays(replaced.days), time: replaced.time === null ? null : formatTimeRange(replaced.time.start, replaced.time.end) };
}

/** Where a section meets, as a sentence (spec a, principle 4: never a blank). */
export function roomText(location: SectionLocation): string {
  switch (location.kind) {
    case "room":
      return location.buildingName === undefined ? location.text : `${location.text} (${location.buildingName})`;
    case "online":
      return "Online";
    case "tba":
      return "On campus, not posted yet";
  }
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/** "two" for 2; digits from 10 up. */
export function countWord(count: number): string {
  return NUMBER_WORDS[count] ?? String(count);
}
