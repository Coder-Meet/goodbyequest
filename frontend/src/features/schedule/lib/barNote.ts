import type { LocalDate } from "@/domain/dates";
import { monthDay, type ViewMode } from "./calendar";
import type { HourRange } from "./layout";
import { type ClassSpan, teachingWeek } from "./term";
import { hourLabel } from "./view";

export interface BarNoteInput {
  mode: ViewMode;
  /** The date on screen. */
  date: LocalDate;
  span: ClassSpan | null;
  fit: boolean;
  hours: HourRange;
}

/**
 * The calendar bar's note (spec f): "Week 1 · classes run Jan 11 to Apr 12". The month leaves out
 * the week and the day leaves out the class dates; with Fit to my classes off, the chosen hours take
 * the dates' place. Nominal term dates can be a week off (Winter 2027 starts Jan 11, the term code
 * says Jan 4), so only posted dates number a week or are printed. Null when there is nothing to say.
 */
export function barNote({ mode, date, span, fit, hours }: BarNoteInput): string | null {
  const posted = span?.posted === true ? span : null;
  const week = posted === null || mode === "month" ? null : teachingWeek(date, posted);
  const dates = posted === null || mode === "day" ? null : `classes run ${monthDay(posted.start)} to ${monthDay(posted.end)}`;
  const parts = [week === null ? null : `Week ${week}`, fit ? dates : `${hourLabel(hours.from)}–${hourLabel(hours.to)}`].filter(
    (part): part is string => part !== null,
  );
  if (parts.length === 0) return null;
  const note = parts.join(" · ");
  return `${note.charAt(0).toUpperCase()}${note.slice(1)}`;
}
