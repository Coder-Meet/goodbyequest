import { type ApiError, isApiError, userMessage } from "@/api";
import type { Schedule } from "@/domain/schedule";

/** What a first schedule is called when adding a section creates it (AS-01). */
export const FIRST_SCHEDULE_NAME = "My First Schedule";

/** AS-09, word for word: the backend's own sentence names the term by its code. */
export const TERM_MISMATCH_MESSAGE =
  "That course section is from a different term than this schedule. Switch terms or create a schedule for the other term.";

/** "Schedule 3" for a third schedule (AS-04), or the next number no schedule of the term is called yet. */
export function nextScheduleName(schedules: readonly Pick<Schedule, "name">[]): string {
  const taken = new Set(schedules.map((schedule) => schedule.name.trim().toLowerCase()));
  let number = schedules.length + 1;
  while (taken.has(`schedule ${number}`)) number += 1;
  return `Schedule ${number}`;
}

const isTermMismatch = (error: unknown): error is ApiError =>
  isApiError(error) && error.kind === "validation" && error.code === "term_mismatch";

export const isDuplicate = (error: unknown): error is ApiError => isApiError(error) && error.kind === "conflict";

/** Why an add failed, in a sentence for the screen. */
export function addFailureReason(error: unknown): string {
  return isTermMismatch(error) ? TERM_MISMATCH_MESSAGE : userMessage(error);
}
