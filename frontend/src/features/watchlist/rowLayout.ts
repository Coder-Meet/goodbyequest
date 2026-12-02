/**
 * The watchlist table's grid (watchlist.css), as class names. `head` carries the columns only; an
 * `item` row (a section, a loading row, the empty state's example) also becomes three lines on a
 * phone: code and seats, title and status, alert and remove. Display stays a utility class in the
 * markup, so a utility can still hide a row.
 */
export const rowClass = {
  head: "grid wl-row",
  item: "grid wl-row wl-row--item",
} as const;

/** Where each cell sits in a phone's three lines. */
export const area = {
  id: "wl-id",
  title: "wl-title",
  seats: "wl-seats",
  status: "wl-status",
  alert: "wl-alert",
  remove: "wl-remove",
} as const;
