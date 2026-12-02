import type { Seats } from "@/domain/seats";
import type { WatchlistItem } from "@/domain/watchlist";

/**
 * What UW said about one course's seats, as the page sees its live-seats read (map WL-20, BUG-48;
 * specs/watchlist-settings.md 9.3.5). `GET /api/watchlist` returns the server's stored seat copy with
 * no time, so the page asks `GET /api/courses/{id}/seats` for each watched course.
 *
 * - `pending`: the first answer is on its way.
 * - `unavailable`: it failed, or the server answered with its stored copy (`source: "db"`).
 * - `live`: UW's numbers by class number, read at `at`.
 */
export type CourseSeatsRead =
  | { kind: "pending" }
  | { kind: "unavailable" }
  | { kind: "live"; byClassNumber: ReadonlyMap<number, Seats>; at: Date };

/** Where a row's seat numbers come from. `saved` is the server's stored copy, of unknown age. */
export type SeatsSource = { kind: "live"; at: Date } | { kind: "checking" } | { kind: "saved" };

export interface WatchedSeats {
  /** The rows with UW's live numbers in place of the stored ones wherever UW gave them. */
  items: WatchlistItem[];
  /** Where a row's numbers come from, by its watchlist id. */
  sourceOf: (itemId: number) => SeatsSource;
}

/** The distinct courses of the rows, in the rows' order: one live read each. */
export function watchedCourses(items: readonly WatchlistItem[]): string[] {
  return [...new Set(items.map((item) => item.section.courseId))];
}

/**
 * Lays each course's live seats over its rows. A row keeps the stored numbers, marked `saved`, when
 * its course has no live answer or UW's answer does not list its class number (the term no longer
 * has the section). The seats decide the status, the group and whether Notify me is offered, so
 * every one of those follows the live numbers.
 */
export function withLiveSeats(items: readonly WatchlistItem[], readOf: (courseId: string) => CourseSeatsRead): WatchedSeats {
  const sources = new Map<number, SeatsSource>();
  const overlaid = items.map((item) => {
    const read = readOf(item.section.courseId);
    if (read.kind === "pending") {
      sources.set(item.id, { kind: "checking" });
      return item;
    }
    const seats = read.kind === "live" ? read.byClassNumber.get(item.section.classNumber) : undefined;
    if (read.kind !== "live" || seats === undefined) {
      sources.set(item.id, { kind: "saved" });
      return item;
    }
    sources.set(item.id, { kind: "live", at: read.at });
    return { ...item, section: { ...item.section, seats } };
  });
  // Only the rows given here have live numbers; any other id is told the stored copy is all there is.
  return { items: overlaid, sourceOf: (itemId) => sources.get(itemId) ?? { kind: "saved" } };
}

/**
 * The head's one line about the seats on screen:
 * - `checking` while any row's first live answer is on its way;
 * - `live` when every row with a count has UW's numbers, `at` the oldest of their times, so the
 *   line is true of every row;
 * - `saved` when none has, `mixed` when only some have (each row then says which it is);
 * - `none` when no row has a seat count at all.
 */
export type SeatsLine = { kind: "none" } | { kind: "checking" } | { kind: "live"; at: Date } | { kind: "saved" } | { kind: "mixed" };

export function seatsLine({ items, sourceOf }: WatchedSeats): SeatsLine {
  let oldest: Date | null = null;
  let saved = 0;
  for (const item of items) {
    const source = sourceOf(item.id);
    if (source.kind === "checking") return { kind: "checking" };
    if (source.kind === "live") {
      if (oldest === null || source.at < oldest) oldest = source.at;
    } else if (item.section.seats.status !== "unknown") {
      saved += 1;
    }
  }
  if (oldest === null) return saved > 0 ? { kind: "saved" } : { kind: "none" };
  return saved > 0 ? { kind: "mixed" } : { kind: "live", at: oldest };
}
