/** A calendar date with no time and no time zone, such as the first day of classes. */
export interface LocalDate {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Reads "YYYY-MM-DD" as a calendar date. `new Date("2026-04-06")` means midnight UTC, which is
 * the evening of April 5 in Waterloo; that is how the old export lost the last class of term.
 */
export function parseLocalDate(value: string | null | undefined): LocalDate | null {
  const match = value == null ? null : ISO_DATE.exec(value.trim());
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return isRealDate(year, month, day) ? { year, month, day } : null;
}

/** Midnight at the start of that date in the browser's time zone. */
export function localDateToDate(date: LocalDate): Date {
  return new Date(date.year, date.month - 1, date.day);
}

/** The calendar date a moment falls on in the browser's time zone (for "today", pass `new Date()`). */
export function localDateOf(moment: Date): LocalDate {
  return { year: moment.getFullYear(), month: moment.getMonth() + 1, day: moment.getDate() };
}

/** Negative when `a` is earlier than `b`, zero when they are the same day, positive when later. */
export function compareLocalDates(a: LocalDate, b: LocalDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

/** The date `days` days after `date` (before it, for a negative count). */
export function addDays(date: LocalDate, days: number): LocalDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

// Date, then "T" or a space, then time with optional seconds and fraction, then an optional offset.
const SERVER_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/;

function offsetMinutes(offset: string | undefined): number {
  if (offset === undefined || offset === "Z") return 0;
  const digits = offset.slice(1).replace(":", "");
  const minutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2));
  return offset.startsWith("-") ? -minutes : minutes;
}

/**
 * Reads a timestamp from the backend. Besides ISO 8601 it sends Python's `str(datetime)`:
 * a space instead of "T", microseconds, and sometimes no offset. Browsers disagree on those
 * (Safari rejects the space; all of them read a missing offset as local time), so the pieces
 * are read here. A value with no offset is UTC, which is what the server stores.
 */
export function parseServerDateTime(value: string | null | undefined): Date | null {
  const match = value == null ? null : SERVER_DATE_TIME.exec(value.trim());
  if (match === null) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? 0);
  const millisecond = Number((match[7] ?? "").padEnd(3, "0").slice(0, 3));
  if (!isRealDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null;

  const utc = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  return new Date(utc - offsetMinutes(match[8]) * 60_000);
}
