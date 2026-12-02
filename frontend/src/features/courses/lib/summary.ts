import type { Section } from "@/domain/section";
import { groupSections, type SectionGroup } from "@/features/course-kit";
import { formatDays, pluralize } from "@/lib/format";

/**
 * What a course row says about its sections before they are opened (DESIGN-SPEC e, Course row). The
 * seats are counted on the course's main type, the first in UW's order (lectures, usually), so an
 * open test cannot make a full course look open.
 */
export type SeatSummary =
  /** One section in all: its status and its numbers, "Open 245/300". */
  | { kind: "single"; section: Section }
  /** "Open · 4 of 4 lectures": how many of the main type still have room, under the best status among them. */
  | { kind: "withRoom"; tone: "open" | "nearlyFull"; withRoom: number; total: number; noun: string }
  /** "Full · all 3 lectures". */
  | { kind: "allFull"; total: number; noun: string }
  /** "Full · 2 of 3 lectures full": none has room, and the others have no seat counts. */
  | { kind: "someFull"; full: number; total: number; noun: string }
  /** No section of the main type has seat counts. */
  | { kind: "unknown"; total: number; noun: string };

/** The type's name in a sentence: "lectures", "test", "PRJ sections", or "sections" for untyped data. */
function nounOf(group: SectionGroup): string {
  const count = group.sections.length;
  if (group.word === null) return pluralize(count, "section");
  return group.type === "OTHER" ? `${group.word} ${pluralize(count, "section")}` : group.word.toLowerCase();
}

/** Null for no sections: the row says the course is not offered instead. */
export function seatSummary(sections: readonly Section[]): SeatSummary | null {
  const [main] = groupSections(sections);
  if (main === undefined) return null;
  const [only] = sections;
  if (sections.length === 1 && only !== undefined) return { kind: "single", section: only };

  const total = main.sections.length;
  const noun = nounOf(main);
  const count = (status: Section["seats"]["status"]) => main.sections.filter((section) => section.seats.status === status).length;
  const open = count("open");
  const withRoom = open + count("nearlyFull");
  const full = count("full");
  if (withRoom > 0) return { kind: "withRoom", tone: open > 0 ? "open" : "nearlyFull", withRoom, total, noun };
  if (full === total) return { kind: "allFull", total, noun };
  if (full > 0) return { kind: "someFull", full, total, noun };
  return { kind: "unknown", total, noun };
}

/** One type's clause: "Lectures Tue Thu, 10:00 to 15:50 · 1 online", "Test Mon 18:00–19:50". */
function meetingClause(group: SectionGroup): string {
  const count = group.sections.length;
  const word = group.word ?? (count === 1 ? "Section" : "Sections");
  const online = group.sections.filter((section) => section.meeting === "online").length;
  const timed = group.sections.filter((section) => section.meeting === "scheduled");
  const [firstTime, ...otherTimes] = timed.flatMap((section) => (section.time === null ? [] : [section.time]));
  if (firstTime === undefined) {
    const lower = group.type === "OTHER" ? word : word.toLowerCase();
    return online === count ? `${online === 1 ? "Online" : `${online} online`} ${lower}, no meeting time` : `${word}, times not posted`;
  }
  const days = formatDays(timed.flatMap((section) => section.days));
  // "HH:MM" on a 24-hour clock compares as text.
  const start = otherTimes.reduce((earliest, time) => (time.start < earliest ? time.start : earliest), firstTime.start);
  const end = otherTimes.reduce((latest, time) => (time.end > latest ? time.end : latest), firstTime.end);
  const when = timed.length === 1 ? `${days} ${start}–${end}` : `${days}, ${start} to ${end}`;
  return `${word} ${when}${online > 0 ? ` · ${online} online` : ""}`;
}

/**
 * When a course meets, in words (DESIGN-SPEC e, Course row; h: hover pays out information): one
 * clause per type, in UW's order. "Lectures Mon Wed Fri, 12:30 to 14:20 · 1 online · Tutorials Mon,
 * 16:00 to 17:20 · Test Mon 19:00–20:50". Null for no sections.
 */
export function meetingLine(sections: readonly Section[]): string | null {
  const groups = groupSections(sections);
  return groups.length === 0 ? null : groups.map(meetingClause).join(" · ");
}
