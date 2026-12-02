import { compareLocalDates, type LocalDate } from "@/domain/dates";
import type { Section } from "@/domain/section";
import { groupSections } from "@/features/course-kit";

/** One type's share of a term's sections: 4 lectures. */
export interface TypeCount {
  count: number;
  word: string;
}

/**
 * The term's sections counted by type, in UW's order: "4 lectures", "4 tutorials", "1 test". A type
 * UW sends without a name here keeps its letters ("1 PRJ"); sections whose data has no type are
 * counted as sections.
 */
export function typeCounts(sections: readonly Section[]): TypeCount[] {
  return groupSections(sections).map((group) => {
    const count = group.sections.length;
    if (group.word === null) return { count, word: count === 1 ? "section" : "sections" };
    return { count, word: group.type === "OTHER" ? group.word : group.word.toLowerCase() };
  });
}

/** The first and the last day any section meets, when the data has dates. */
export function classDates(sections: readonly Section[]): { start: LocalDate; end: LocalDate } | null {
  let range: { start: LocalDate; end: LocalDate } | null = null;
  for (const { dates } of sections) {
    if (dates === null) continue;
    range =
      range === null
        ? { ...dates }
        : {
            start: compareLocalDates(dates.start, range.start) < 0 ? dates.start : range.start,
            end: compareLocalDates(dates.end, range.end) > 0 ? dates.end : range.end,
          };
  }
  return range;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const monthDay = (date: LocalDate) => `${MONTHS[date.month - 1] ?? ""} ${date.day}`;

/** "Classes run Jan 11 to Apr 12, 2027." */
export function classDatesSentence(range: { start: LocalDate; end: LocalDate }): string {
  const startYear = range.start.year === range.end.year ? "" : `, ${range.start.year}`;
  return `Classes run ${monthDay(range.start)}${startYear} to ${monthDay(range.end)}, ${range.end.year}.`;
}

/**
 * What the term's sections do not post yet, as one sentence, or null when it is all there: "Rooms
 * and instructors for Winter 2027 are not posted yet." Online sections have no room to post.
 */
export function unpostedSentence(sections: readonly Section[], termLabel: string): string | null {
  if (sections.length === 0) return null;
  const roomsMissing = sections.some((section) => section.location.kind === "tba") && !sections.some((section) => section.location.kind === "room");
  const instructorsMissing = sections.every((section) => section.instructor === null);
  if (roomsMissing && instructorsMissing) return `Rooms and instructors for ${termLabel} are not posted yet.`;
  if (roomsMissing) return `Rooms for ${termLabel} are not posted yet.`;
  if (instructorsMissing) return `Instructors for ${termLabel} are not posted yet.`;
  return null;
}
