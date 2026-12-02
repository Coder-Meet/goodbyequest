import { isApiError } from "@/api";
import { formatClock } from "@/lib/format";

/**
 * Failures said in place, with what failed, when, and what still holds (DESIGN-SPEC e, Error state;
 * m.6). The time is printed so a student can tell an old failure from a new one; `time` is passed
 * on so the sentence can set it in mono.
 */
export interface FailureSentence {
  text: string;
  time: string;
}

/** "The search timed out at 15:24", or the closest plain account of what happened. */
function whatHappened(error: unknown, request: string, time: string): string {
  switch (isApiError(error) ? error.kind : null) {
    case "timeout":
      return `The ${request} timed out at ${time}`;
    case "network":
      return `The server couldn’t be reached at ${time}`;
    case "server":
      return `The server ran into a problem at ${time}`;
    case "rate_limited":
      return `The server asked for fewer requests at ${time}`;
    default:
      return `The ${request} failed at ${time}`;
  }
}

/** The first page did not load: "Couldn't load courses. The search timed out at 15:24. Your search and filters are kept." */
export function listFailure(error: unknown, at: Date): FailureSentence {
  const time = formatClock(at);
  return { text: `Couldn’t load courses. ${whatHappened(error, "search", time)}. Your search and filters are kept.`, time };
}

/** A later page did not load: "Couldn't load more courses. The request timed out at 15:24; the courses above stay." */
export function moreFailure(error: unknown, at: Date): FailureSentence {
  const time = formatClock(at);
  return { text: `Couldn’t load more courses. ${whatHappened(error, "request", time)}; the courses above stay.`, time };
}
