import { limits } from "@/content/limits";

/**
 * The watchlist page's sentences (DESIGN-SPEC i, Watchlist; map 7). No exclamation marks; a
 * section is named the way sentences name it ("BET 210 LEC 081").
 */

export const SLOTS = limits.watchlistPerTerm;

export const PER_TERM = `Up to ${SLOTS} sections per term.`;
/** True because the page asks UW for each watched course's live seats (useWatchedSeats). */
export const CHECKED_WHEN = "Seat counts are checked when you open this page and again when you come back to it.";

/**
 * The head's seats line (WL-20) and a row's line under its status. "Saved" is the server's stored
 * copy, whose age the data does not give, so it gets no time.
 */
export const SEATS_CHECKING = "Checking seats…";
export const SEATS_SAVED = "Saved seats, not live";
export const SEATS_MIXED = "Some seats saved, not live";
export const ROW_CHECKING = "checking…";
export const ROW_SAVED = "saved, not live";
/** Map 7.1, X3: the poller checks every armed item in every term, not only the one on screen. */
export const EVERY_TERM = "Alerts stay on for every term you set them in.";
export const ORDER_NOTE = "Full first, then nearly full, then open";
export const NO_SLOTS_LEFT = "No slots left";

export const allUsed = (termLabel: string) => `All ${SLOTS} are used for ${termLabel}.`;
export const limitNote = (termLabel: string) =>
  `To watch another ${termLabel} section, stop watching one of these first. Until then, Watch buttons on course pages say why they are off.`;

/**
 * How alerts work, under the list. The address is the account's: the alert email goes to the
 * address the student signs in with (since 2026-11-19 the server takes it from the sign-in token).
 */
export const alertRule = (email: string | null) =>
  `Notify me turns an alert on for a full section. We email you once${email === null ? "" : ` at ${email}`}, when UW’s data shows an open seat; then the row says Emailed with the date, and you can turn it on again.`;

export const OPEN_NOW = "Open now: the email goes out on the next check, within about a minute.";
export const FULL_ONLY = "Alerts are for full sections";

export const LOADING = "Loading your watchlist…";
export const LOAD_FAILED = "Couldn’t load your watchlist.";
export const ALERTS_STILL_ON = "Your alerts are still on: they are checked whether or not this page is open.";

export const EMPTY_TITLE = "Your watchlist is empty.";
export const EMPTY_BODY = `Full sections get a Watch button on their course page. Watch one, turn on Notify me, and we email you once when a seat opens. Up to ${SLOTS} sections per term.`;

export const alertOnToast = (name: string) => `Alert on for ${name}. We’ll email you once when a seat opens.`;
export const alertOffToast = (name: string) => `Alert off for ${name}. No email will come for it.`;
export const alertFailedToast = (name: string, enabled: boolean) => `Couldn’t turn the alert ${enabled ? "on" : "off"} for ${name}. Nothing changed.`;
export const removedToast = (name: string) => `Removed ${name} from your watchlist.`;
export const seatOpenedToast = (name: string, when: string | null) => `A seat opened in ${name}. We emailed you${when === null ? "" : ` ${when}`}.`;

/** A row's second line once its alert has emailed and the section has room: what to do next. */
export const seatOpenedLine = (when: string | null, classNumber: string) =>
  `A seat opened${when === null ? "" : ` ${when}`}. Add class ${classNumber} on Quest.`;

/** A row whose class number the term's data no longer has (BUG-47): never "Available". */
export const notInTerm = (termLabel: string) => `Not in UW’s ${termLabel} data any more.`;

export const UNSUBSCRIBE_TITLE = "Turn off your watchlist alerts?";
export const UNSUBSCRIBE_FROM = "You came from the link at the bottom of an alert email.";
export const UNSUBSCRIBE_KEEPS = "The sections stay on your list; only the emails stop.";
export const turnedOffToast = (count: number) =>
  `Turned off ${count === 1 ? "the alert" : `${count} alerts`}. No more alert emails will come for ${count === 1 ? "it" : "them"}.`;
export const turnOffFailedToast = (stillOn: readonly string[], total: number) =>
  stillOn.length === total
    ? "Couldn’t turn off your alerts. Nothing changed."
    : `Turned off ${total - stillOn.length} of ${total} alerts. Still on: ${stillOn.join(", ")}.`;
