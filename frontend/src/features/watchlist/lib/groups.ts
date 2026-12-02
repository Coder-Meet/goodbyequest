import type { SeatStatus } from "@/domain/seats";
import type { WatchlistItem } from "@/domain/watchlist";

export interface WatchlistGroup {
  status: SeatStatus;
  items: WatchlistItem[];
}

/** Full first, because those are the rows that need an alert; then nearly full, open, and unknown seats. */
const GROUP_ORDER: readonly SeatStatus[] = ["full", "nearlyFull", "open", "unknown"];

/**
 * The watched sections by seat status (WL-08; DESIGN-SPEC f, Watchlist). The status comes from the
 * seat numbers, never from the server's own word, which calls a section with no seat count
 * "available" (BUG-47). Inside a group the server's order (newest first) is kept. Empty groups are
 * left out.
 */
export function groupByStatus(items: readonly WatchlistItem[]): WatchlistGroup[] {
  return GROUP_ORDER.map((status) => ({ status, items: items.filter((item) => item.section.seats.status === status) })).filter(
    (group) => group.items.length > 0,
  );
}
