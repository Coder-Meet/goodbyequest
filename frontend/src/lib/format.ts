import type { Weekday } from "@/domain/dayPattern";

/**
 * Number, word, date, time and day formatting for everything a student reads. Output follows the
 * copy rules in DESIGN-SPEC d.1: 24-hour times with an en dash and no spaces (10:00–11:20), days as
 * words (Tue Thu), counts grouped with commas (10,950).
 */

const countFormat = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 });

/** 10950 → "10,950". Rounds to a whole number. */
export function formatCount(value: number): string {
  return countFormat.format(value);
}

/** The word alone: `pluralize(4, "lecture")` → "lectures". `many` covers irregular plurals. */
export function pluralize(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? one : many;
}

/** The count and the word: `plural(10950, "course")` → "10,950 courses". */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${formatCount(count)} ${pluralize(count, one, many)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export type DateStyle = "dayMonth" | "dayMonthYear" | "monthDay" | "monthDayYear";

/**
 * A calendar date in local time. Written out by hand rather than through `Intl`, whose short month
 * names differ between locales and runtimes ("Nov" or "Nov.").
 *
 * - `dayMonth` "12 Nov" (an alert's date), `dayMonthYear` "19 Nov 2026"
 * - `monthDay` "Jan 11" (a week's range), `monthDayYear` "Jan 11, 2027"
 */
export function formatDate(date: Date, style: DateStyle = "dayMonth"): string {
  const day = date.getDate();
  const month = MONTHS[date.getMonth()] ?? "";
  const year = date.getFullYear();
  switch (style) {
    case "dayMonth":
      return `${day} ${month}`;
    case "dayMonthYear":
      return `${day} ${month} ${year}`;
    case "monthDay":
      return `${month} ${day}`;
    case "monthDayYear":
      return `${month} ${day}, ${year}`;
  }
}

const pad2 = (value: number) => String(value).padStart(2, "0");

/** The time of day of a moment, 24-hour: "15:22" ("Seats updated 15:22"). */
export function formatClock(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

const CLOCK_TIME = /^(\d{1,2}):(\d{2})$/;

/** What a time the data does not really have prints as (spec a, principle 4: never a blank or a guess). */
export const TIME_NOT_POSTED = "Not posted";

function clockParts(time: string): { hour: number; minute: number } | null {
  const match = CLOCK_TIME.exec(time);
  if (match === null) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour > 23 || minute > 59 ? null : { hour, minute };
}

/**
 * "10:00" and "11:20" → "10:00–11:20". Times are "HH:MM", as the data layer gives them; anything
 * else ("TBA", "25:00") prints "Not posted" rather than a wrong time or an error in the page.
 */
export function formatTimeRange(start: string, end: string): string {
  if (clockParts(start) === null || clockParts(end) === null) return TIME_NOT_POSTED;
  return `${start}–${end}`;
}

/** "13:30" → "1:30 PM", "00:05" → "12:05 AM"; a malformed time prints "Not posted". */
export function formatTime12h(time: string): string {
  const parts = clockParts(time);
  if (parts === null) return TIME_NOT_POSTED;
  const suffix = parts.hour < 12 ? "AM" : "PM";
  return `${parts.hour % 12 === 0 ? 12 : parts.hour % 12}:${pad2(parts.minute)} ${suffix}`;
}

/** Monday first, Sunday last: the order UW and the backend write meeting patterns in. */
const WEEK_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];
const DAY_WORDS: Readonly<Record<Weekday, string>> = { 0: "Sun", 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat" };
/** UW's canonical tokens. Thursday is always "Th" (never "R"), Saturday "S", Sunday "Su" (never "U"). */
const DAY_TOKENS: Readonly<Record<Weekday, string>> = { 0: "Su", 1: "M", 2: "T", 3: "W", 4: "Th", 5: "F", 6: "S" };

export type DayStyle = "words" | "tokens";

/**
 * Meeting days in week order, each once, separated by spaces. `words` (the default, for screens)
 * gives "Tue Thu"; `tokens` gives UW's canonical letters, "T Th". An empty set gives "".
 */
export function formatDays(days: Iterable<Weekday>, style: DayStyle = "words"): string {
  const present = new Set(days);
  const names = style === "words" ? DAY_WORDS : DAY_TOKENS;
  return WEEK_ORDER.filter((day) => present.has(day))
    .map((day) => names[day])
    .join(" ");
}
