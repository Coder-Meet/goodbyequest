import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { queryKeys, useApiClient } from "@/api";
// The data layer exports live seats as one hook per course (`useLiveSeats`), which cannot be called
// for a list of courses. Until it exports the query's options,
// the same query is written here: same key, request, normalising and options, so a course page
// and the watchlist share one cache entry.
import { getCourseSeats } from "@/api/endpoints/courses";
import { type LiveSeats, normalizeLiveSeats } from "@/domain/course";
import type { WatchlistItem } from "@/domain/watchlist";
import { type CourseSeatsRead, seatsLine, type SeatsLine, type WatchedSeats, watchedCourses, withLiveSeats } from "./lib/liveSeats";

/** As `useLiveSeats`: an answer is fresh for a minute, so coming back sooner asks UW nothing. */
const SEATS_STALE_MS = 60_000;

interface WatchedSeatsState extends WatchedSeats {
  line: SeatsLine;
  /** A live read is on its way (the first one, a focus refetch or Refresh). */
  fetching: boolean;
  /** Asks UW again for every watched course, however fresh the last answer is. */
  refresh: () => void;
}

function readOf(result: UseQueryResult<LiveSeats>): CourseSeatsRead {
  const { data } = result;
  if (data === undefined) return result.isError ? { kind: "unavailable" } : { kind: "pending" };
  if (!data.isLive) return { kind: "unavailable" };
  // A live answer whose time did not parse is dated by when it arrived, at most seconds later.
  return { kind: "live", byClassNumber: data.byClassNumber, at: data.refreshedAt ?? new Date(result.dataUpdatedAt) };
}

/**
 * UW's live seat counts for the watched sections (WL-20, BUG-48): one read per distinct course (at
 * most five), again when the window comes back after a minute and on Refresh. Failures are silent,
 * like the course page's: the stored numbers stay and the rows say they are saved, not live.
 */
export function useWatchedSeats(items: readonly WatchlistItem[] | undefined, termCode: string): WatchedSeatsState {
  const api = useApiClient();
  const courses = items === undefined ? [] : watchedCourses(items);
  const results = useQueries({
    queries: courses.map((courseId) => ({
      queryKey: queryKeys.courseSeats(courseId, termCode),
      queryFn: async ({ signal }: { signal: AbortSignal }) => normalizeLiveSeats(await getCourseSeats(api, courseId, termCode, signal)),
      staleTime: SEATS_STALE_MS,
      refetchOnWindowFocus: true,
      retry: false,
      meta: { silent: true },
    })),
  });

  const reads = new Map<string, CourseSeatsRead>();
  for (const [index, courseId] of courses.entries()) {
    const result = results[index];
    if (result !== undefined) reads.set(courseId, readOf(result));
  }
  const watched = withLiveSeats(items ?? [], (courseId) => reads.get(courseId) ?? { kind: "pending" });

  return {
    ...watched,
    line: seatsLine(watched),
    fetching: results.some((result) => result.isFetching),
    refresh: () => {
      for (const result of results) void result.refetch();
    },
  };
}
