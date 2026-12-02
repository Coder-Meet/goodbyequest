import { useEffect, useRef } from "react";
import type { AlertState, WatchlistItem } from "@/domain/watchlist";
import { sectionName } from "@/features/course-kit";
import { notify } from "@/lib/notify";
import { seatOpenedToast } from "./copy";
import { emailedWhen } from "./lib/alertControl";

/**
 * Says so when an alert the page showed as on has emailed since (watchlist.html?state=opened): the
 * server found an open seat between two reads of the list (a refresh, or coming back to the tab).
 * An email that went out before the page opened is already on its row and gets no toast. Each row
 * is compared with how it was last seen, so a repeated read never says it twice.
 */
export function useSeatOpenedToasts(items: readonly WatchlistItem[] | undefined, dataUpdatedAt: number): void {
  const seen = useRef(new Map<number, AlertState>());
  useEffect(() => {
    if (items === undefined) return;
    for (const item of items) {
      if (seen.current.get(item.id) === "armed" && item.alert === "sent") {
        const when = item.lastNotifiedAt === null ? null : emailedWhen(item.lastNotifiedAt, new Date(dataUpdatedAt));
        notify.success(seatOpenedToast(sectionName(item.section), when === null ? null : `${when.preposition} ${when.text}`), {
          codes: when?.preposition === "at" ? [when.text] : [],
        });
      }
      seen.current.set(item.id, item.alert);
    }
  }, [items, dataUpdatedAt]);
}
