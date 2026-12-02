// "HH:MM", "H:MM" or "HH:MM:SS" (with optional fractions of a second).
const CLOCK_TIME = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/;

interface ClockParts {
  hour: number;
  minute: number;
}

function clockParts(value: string): ClockParts | null {
  const match = CLOCK_TIME.exec(value.trim());
  if (match === null) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

/**
 * A time of day as "HH:MM" on a 24-hour clock. Seconds are dropped (the schedule endpoints send
 * "10:30:00" for some rows and "10:30" for others). Null for anything that is not a time.
 */
export function parseTime(value: string | null | undefined): string | null {
  const parts = value == null ? null : clockParts(value);
  if (parts === null) return null;
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

/**
 * Minutes since midnight for a time the view models carry ("10:30" is 630).
 * Throws on anything else: pass values that came from `parseTime`.
 */
export function timeToMinutes(time: string): number {
  const parts = clockParts(time);
  if (parts === null) throw new RangeError(`Not a time of day: "${time}"`);
  return parts.hour * 60 + parts.minute;
}
