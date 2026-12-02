import { compareLocalDates, type LocalDate } from "@/domain/dates";
import type { Section } from "@/domain/section";
import { termFromCode } from "@/domain/terms";
import { daysBetween, isWithin, mondayOf } from "./calendar";

/** When classes run. */
export interface ClassSpan {
  start: LocalDate;
  end: LocalDate;
  /**
   * True when the dates come from the sections themselves (UW posts them per section), false for the
   * nominal dates worked out from the term code, which can be a week off (Winter 2027's classes start
   * Jan 11, the nominal rule says Jan 4). Only posted dates are printed.
   */
  posted: boolean;
}

/**
 * The term's class dates from the data: the earliest first day and the latest last day of the
 * sections that carry dates, or the term code's nominal dates when none do (SC-57).
 */
export function classSpan(sections: readonly Pick<Section, "dates">[], termCode: string | null): ClassSpan | null {
  let start: LocalDate | null = null;
  let end: LocalDate | null = null;
  for (const { dates } of sections) {
    if (dates === null) continue;
    if (start === null || compareLocalDates(dates.start, start) < 0) start = dates.start;
    if (end === null || compareLocalDates(dates.end, end) > 0) end = dates.end;
  }
  if (start !== null && end !== null) return { start, end, posted: true };
  const nominal = termCode === null ? null : termFromCode(termCode);
  return nominal === null ? null : { start: nominal.start, end: nominal.end, posted: false };
}

/**
 * The date the page opens on (SC-49): today while classes run, otherwise the nearest end of the
 * term, so a student planning in November sees their first week of classes, not an empty week.
 * Never a date restored from an earlier visit.
 */
export function openingDate(today: LocalDate, span: ClassSpan | null): LocalDate {
  if (span === null || isWithin(today, span.start, span.end)) return today;
  return compareLocalDates(today, span.start) < 0 ? span.start : span.end;
}

/** "Week 1" is the week classes start in; null outside the term. */
export function teachingWeek(date: LocalDate, span: ClassSpan | null): number | null {
  if (span === null || !isWithin(date, mondayOf(span.start), span.end)) return null;
  return Math.floor(daysBetween(mondayOf(span.start), mondayOf(date)) / 7) + 1;
}
