import type { WatchlistItem } from "@/domain/watchlist";
import { formatClock, formatDate } from "@/lib/format";

/**
 * What a row's alert cell offers (WL-12, WL-13; DESIGN-SPEC i, Watchlist). Every row shows its real
 * alert state and can turn an alert off; arming is offered only on a full section, because the
 * poller emails as soon as it sees an open seat.
 *
 * - `notify`: off on a full section: "Notify me".
 * - `on`: armed: "Alert on · Turn off". `openNow` when the stored seats already show room, so the
 *   email goes out on the next check.
 * - `emailed`: the one email went out: "Emailed 12 Nov", with "Turn on again" while the section is
 *   full (`rearm`). An email the data has no time for prints "Emailed" alone.
 * - `opened`: emailed, and the section has room now: the row says so and links to Quest.
 * - `fullOnly`: off on a section with room, or with no seat count: nothing to arm.
 */
export type AlertControl =
  | { kind: "notify" }
  | { kind: "on"; openNow: boolean }
  | { kind: "emailed"; at: Date | null; rearm: boolean }
  | { kind: "opened"; at: Date | null }
  | { kind: "fullOnly" };

export function alertControlFor(item: Pick<WatchlistItem, "alert" | "lastNotifiedAt" | "section">): AlertControl {
  const { status } = item.section.seats;
  const hasRoom = status === "open" || status === "nearlyFull";
  switch (item.alert) {
    case "armed":
      return { kind: "on", openNow: hasRoom };
    case "sent":
      return hasRoom ? { kind: "opened", at: item.lastNotifiedAt } : { kind: "emailed", at: item.lastNotifiedAt, rearm: status === "full" };
    case "off":
      return status === "full" ? { kind: "notify" } : { kind: "fullOnly" };
  }
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * When an alert email went out, as the row prints it: the time today ("15:24"), the day this year
 * ("12 Nov"), or the full date before that ("12 Nov 2025").
 */
export function emailedWhen(at: Date, now: Date): { text: string; preposition: "at" | "on" } {
  if (sameDay(at, now)) return { text: formatClock(at), preposition: "at" };
  return { text: formatDate(at, at.getFullYear() === now.getFullYear() ? "dayMonth" : "dayMonthYear"), preposition: "on" };
}
