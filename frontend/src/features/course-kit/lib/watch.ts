import { canWatch } from "@/domain/seats";
import type { Section } from "@/domain/section";
import type { WatchlistItem } from "@/domain/watchlist";
import { formatDate } from "@/lib/format";

/**
 * What a row offers for watching (DESIGN-SPEC m.3): a section on the watchlist never offers Watch
 * again; a full one that is not watched offers Watch, switched off while the term's slots are all
 * used; an open, nearly full or unknown one offers nothing.
 */
export type WatchState =
  | { kind: "watching"; item: WatchlistItem }
  | { kind: "canWatch"; slotsFull: boolean }
  | { kind: "none" };

export function watchStateFor(section: Section, watchlist: readonly WatchlistItem[], slotsPerTerm: number): WatchState {
  const item = watchlist.find(
    (candidate) => candidate.section.classNumber === section.classNumber && candidate.section.courseId === section.courseId,
  );
  if (item !== undefined) return { kind: "watching", item };
  if (!canWatch(section.seats.enrolled, section.seats.capacity)) return { kind: "none" };
  return { kind: "canWatch", slotsFull: watchlist.length >= slotsPerTerm };
}

/** The alert under "Watching": "Alert on", "Emailed 12 Nov", or nothing for an alert that is off. */
export function alertLine(item: WatchlistItem): string | null {
  switch (item.alert) {
    case "armed":
      return "Alert on";
    case "sent":
      return item.lastNotifiedAt === null ? null : `Emailed ${formatDate(item.lastNotifiedAt, "dayMonth")}`;
    case "off":
      return null;
  }
}
