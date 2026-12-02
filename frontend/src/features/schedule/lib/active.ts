import type { Schedule } from "@/domain/schedule";

export interface ActiveScheduleInputs {
  /** `?schedule=<id>` from the address. */
  requested: number | null;
  /** The schedule last open in this term, remembered for the student. */
  remembered: number | null;
  /** The schedule open on this page a moment ago. */
  previous: number | null;
}

/**
 * Which schedule the page shows (SC-04): the one the address asks for when it is in the term, else
 * the remembered one if it still exists, else the one open before, else the first (newest) one.
 */
export function chooseActiveSchedule(schedules: readonly Schedule[], { requested, remembered, previous }: ActiveScheduleInputs): Schedule | null {
  const byId = (id: number | null) => (id === null ? undefined : schedules.find((schedule) => schedule.id === id));
  return byId(requested) ?? byId(remembered) ?? byId(previous) ?? schedules[0] ?? null;
}

/** The schedule id in `?schedule=`, or null for anything that is not a positive whole number. */
export function parseScheduleParam(value: string | null): number | null {
  if (value === null || !/^[1-9]\d{0,9}$/.test(value)) return null;
  return Number(value);
}
