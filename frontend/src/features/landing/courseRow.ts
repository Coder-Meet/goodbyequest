import type { SeatStatus } from "@/domain/seats";
import { timeToMinutes } from "@/domain/time";
import { formatDays, formatTimeRange } from "@/lib/format";
import type { PrintedSection, PrintedType } from "./snapshot";
import { clock } from "./week";

/** The order a course's section types are listed in (DESIGN-SPEC e, Section row). */
const TYPE_ORDER: readonly PrintedType[] = ["LEC", "TUT", "TST"];

const TYPE_WORDS: Readonly<Record<PrintedType, readonly [one: string, many: string]>> = {
  LEC: ["Lecture", "Lectures"],
  TUT: ["Tutorial", "Tutorials"],
  TST: ["Test", "Tests"],
};

const typeWord = (type: PrintedType, count: number) => TYPE_WORDS[type][count === 1 ? 0 : 1];

function byType(sections: readonly PrintedSection[]): { type: PrintedType; sections: PrintedSection[] }[] {
  return TYPE_ORDER.map((type) => ({ type, sections: sections.filter((section) => section.type === type) })).filter(
    (group) => group.sections.length > 0,
  );
}

/**
 * The row's seat summary, counted on the course's main type so an open test cannot make a full course
 * look open (DESIGN-SPEC e, Course row): "Full · all 3 lectures", "Open · 4 of 4 lectures".
 */
export function seatSummary(sections: readonly PrintedSection[]): { status: SeatStatus; words: string } {
  const main = byType(sections)[0];
  if (main === undefined) return { status: "unknown", words: "no sections" };
  const statuses = main.sections.map((section) => section.seats.status);
  const count = main.sections.length;
  const word = typeWord(main.type, count).toLowerCase();
  const withRoom = statuses.filter((status) => status === "open" || status === "nearlyFull").length;
  if (withRoom === 0) return { status: statuses.every((status) => status === "full") ? "full" : "unknown", words: `all ${count} ${word}` };
  return { status: statuses.includes("open") ? "open" : "nearlyFull", words: `${withRoom} of ${count} ${word}` };
}

/**
 * When a course meets, in words, one clause per type, as a course row pays it out on hover:
 * "Lectures Mon Wed, 10:00 to 17:20 · Test Tue 19:00–20:50".
 */
export function meetingPattern(sections: readonly PrintedSection[]): string {
  return byType(sections)
    .map(({ type, sections: group }) => {
      const word = typeWord(type, group.length);
      const timed = group.flatMap((section) => (section.time === null ? [] : [{ days: section.days, ...section.time }]));
      const [first, ...others] = timed;
      if (first === undefined) return `${word}, no meeting time`;
      const days = formatDays(timed.flatMap((meeting) => meeting.days));
      if (others.length === 0) return `${word} ${days} ${formatTimeRange(first.start, first.end)}`;
      const start = Math.min(...timed.map((meeting) => timeToMinutes(meeting.start)));
      const end = Math.max(...timed.map((meeting) => timeToMinutes(meeting.end)));
      return `${word} ${days}, ${clock(start)} to ${clock(end)}`;
    })
    .join(" · ");
}
