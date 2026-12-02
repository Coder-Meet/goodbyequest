import { useCallback } from "react";
import { type Term, useLiveSeats } from "@/api";
import type { LiveSeats } from "@/domain/course";
import { formatClock } from "@/lib/format";
import { notify } from "@/lib/notify";

/** How old the seat counts on screen are, as the page head says it (DESIGN-SPEC m.7). */
export type SeatFreshness =
  /** The first live request is still out; the stored counts show meanwhile. */
  | { kind: "checking" }
  /** Straight from UW. `at` is when UW was asked, when the answer says. */
  | { kind: "live"; at: Date | null }
  /** The stored copy: the backend answered from its database, or the request failed (CD-14). */
  | { kind: "saved" };

export interface CourseSeats {
  /** For `SectionList`: its numbers replace the stored ones only when they are live. */
  live: LiveSeats | null;
  freshness: SeatFreshness;
  /** Asking again while counts are on screen: the counts stay and the table says it is busy. */
  refreshing: boolean;
  /** The refresh control (CD-15). A failure keeps the counts and says so in one toast. */
  refresh: () => void;
}

/**
 * Live seat counts for a course page (CD-14 to CD-16): asked once the page has sections to show,
 * again when the window regains focus or the student presses Refresh, never on a timer (production
 * has one UW API key). Silent, as the data layer makes it; only a refresh the student asked for
 * reports a failure.
 */
export function useCourseSeats(courseId: string, term: Term, { enabled }: { enabled: boolean }): CourseSeats {
  const { data, isFetching, refetch } = useLiveSeats(courseId, term.code, { enabled });

  const freshness: SeatFreshness =
    data === undefined && isFetching ? { kind: "checking" } : data?.isLive === true ? { kind: "live", at: data.refreshedAt } : { kind: "saved" };
  const shownFrom = freshness.kind === "live" && freshness.at !== null ? formatClock(freshness.at) : null;

  const refresh = useCallback(() => {
    void refetch().then((result) => {
      if (!result.isError) return;
      if (shownFrom === null) notify.error("Couldn’t refresh seats. The counts on screen stay.");
      else notify.error(`Couldn’t refresh seats. The counts from ${shownFrom} stay.`, { codes: [shownFrom] });
    });
  }, [refetch, shownFrom]);

  return { live: data ?? null, freshness, refreshing: isFetching && freshness.kind !== "checking", refresh };
}
