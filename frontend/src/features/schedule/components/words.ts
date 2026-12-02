import type { Weekday } from "@/domain/dayPattern";
import type { Section } from "@/domain/section";
import type { Seats } from "@/domain/seats";
import { sectionName, typeWord, whereAndWho } from "@/features/course-kit";
import { formatDays, formatTimeRange, pluralize } from "@/lib/format";
import { dayName } from "../lib/calendar";

/** "16:00" from minutes since midnight. */
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** "16:00–17:20". */
export const span = (start: number, end: number) => formatTimeRange(clock(start), clock(end));

/** When a section meets, in words: "Mon Wed 16:00–17:20", "Mon Wed, time TBA", "Online", "No meeting time posted". */
export function meetingWords(section: Pick<Section, "days" | "time" | "meeting">): string {
  switch (section.meeting) {
    case "scheduled":
      return section.time === null ? formatDays(section.days) : `${formatDays(section.days)} ${formatTimeRange(section.time.start, section.time.end)}`;
    case "daysOnly":
      return `${formatDays(section.days)}, time TBA`;
    case "online":
      return "Online";
    case "unscheduled":
      return "No meeting time posted";
  }
}

const STATUS_WORD: Readonly<Record<Seats["status"], string>> = { open: "Open", nearlyFull: "Nearly full", full: "Full", unknown: "" };

/** "68/68"; null when the numbers are not known. */
export const seatCount = (seats: Seats) => (seats.status === "unknown" ? null : `${seats.enrolled}/${seats.capacity}`);

/** "68/68 Full" (or "68/68 · Full" with that separator), "21/100 Open", "Seats N/A". */
export function seatWords(seats: Seats, separator = " "): string {
  if (seats.status === "unknown") return "Seats N/A";
  return `${seats.enrolled}/${seats.capacity}${separator}${STATUS_WORD[seats.status]}`;
}

/** The room and instructor as one line: "Not posted", "Room TBA · Ann Poe", "MC 4020 · Jane Doe". */
export const whereWords = (section: Section) =>
  whereAndWho(section)
    .map((part) => part.text)
    .join(" · ");

/** "LEC 003 · Lecture · class 8503". */
export function sectionLine(section: Section, code: string): string {
  const word = typeWord(section);
  return [code, word, `class ${section.classNumber}`].filter((part): part is string => part !== null).join(" · ");
}

/**
 * A block's accessible name, the whole sentence (spec j): "CS 479 LEC 003, Mon 16:00 to 17:20, 67 of
 * 67 seats taken, full, conflict 01". The printed fragments are hidden from assistive tech.
 */
export function blockLabel(section: Section, day: Weekday, start: number, end: number, extra: { conflict: number | null; proposal: number | null }): string {
  const { seats } = section;
  const seatPart =
    seats.status === "unknown" ? "seats not known" : `${seats.enrolled} of ${seats.capacity} seats taken${seats.status === "open" ? "" : `, ${seats.status === "full" ? "full" : "nearly full"}`}`;
  return [
    `${sectionName(section)}, ${dayName(day)} ${clock(start)} to ${clock(end)}`,
    seatPart,
    extra.conflict === null ? null : `conflict ${String(extra.conflict).padStart(2, "0")}`,
    extra.proposal === null ? null : `P${extra.proposal}, proposed by Schedule AI, not applied`,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");
}

/** "1 class", "3 classes". */
export const classCount = (count: number) => `${count} ${pluralize(count, "class", "classes")}`;
