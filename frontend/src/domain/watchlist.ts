import type { ApiWatchlistItem } from "@/api/schemas/watchlist";
import { parseServerDateTime } from "./dates";
import { normalizeSection, type Section } from "./section";
import { blankToNull } from "./text";

/**
 * Where a seat alert stands: `armed` will email when a seat opens; `sent` already emailed once
 * (the server disarms it afterwards, so it can be re-armed); `off` was never armed or was turned off.
 */
export type AlertState = "off" | "armed" | "sent";

export interface WatchlistItem {
  /** Watchlist row id: what remove and the alert toggle take. */
  id: number;
  courseTitle: string | null;
  /** Seat counts are the stored copy, not live. Read the status from `section.seats`. */
  section: Section;
  alert: AlertState;
  /** When the alert email went out. Null unless `alert` is "sent". */
  lastNotifiedAt: Date | null;
}

export function alertState(notifyEnabled: boolean, lastNotifiedAt: Date | null): AlertState {
  if (notifyEnabled) return "armed";
  return lastNotifiedAt === null ? "off" : "sent";
}

export function normalizeWatchlistItem(raw: ApiWatchlistItem): WatchlistItem {
  const notifiedAt = parseServerDateTime(raw.last_notified_at);
  const alert = alertState(raw.notify_enabled, notifiedAt);
  return {
    id: raw.id,
    courseTitle: blankToNull(raw.course_title),
    section: normalizeSection(raw.section_id, raw),
    alert,
    lastNotifiedAt: alert === "sent" ? notifiedAt : null,
  };
}

/**
 * The item as it will be once the server accepts an alert toggle, for the optimistic update.
 * Arming clears the "sent" marker, as the server does; disarming leaves a past email on record.
 */
export function withAlert(item: WatchlistItem, enabled: boolean): WatchlistItem {
  if (enabled) return { ...item, alert: "armed", lastNotifiedAt: null };
  return { ...item, alert: item.lastNotifiedAt === null ? "off" : "sent" };
}
