import type { ApiClient } from "../client";
import { deletedResponseSchema } from "../schemas/common";
import { notifyToggleResponseSchema, watchlistAddResponseSchema, watchlistResponseSchema } from "../schemas/watchlist";
import { evenIfUnreadable } from "../unreadable";
import { idSegment } from "./paths";

/* Each write's answer is only an acknowledgement: when it cannot be read, it says what was asked for (`evenIfUnreadable`). */

export function listWatchlist(api: ApiClient, termCode: string, signal?: AbortSignal) {
  return api.request({ path: "/api/watchlist", query: { term: termCode }, schema: watchlistResponseSchema, signal });
}

export function addToWatchlist(api: ApiClient, body: { section_id: number; course_id: string; term_code: string }) {
  return evenIfUnreadable(api.request({ method: "POST", path: "/api/watchlist", body, schema: watchlistAddResponseSchema }), () => ({ added: true }));
}

export function removeFromWatchlist(api: ApiClient, itemId: number) {
  return evenIfUnreadable(api.request({ method: "DELETE", path: `/api/watchlist/${idSegment(itemId)}`, schema: deletedResponseSchema }), () => ({ deleted: true }));
}

export function setWatchlistNotify(api: ApiClient, itemId: number, enabled: boolean) {
  return evenIfUnreadable(
    api.request({ method: "POST", path: `/api/watchlist/${idSegment(itemId)}/notify`, body: { enabled }, schema: notifyToggleResponseSchema }),
    () => ({ id: itemId, notify_enabled: enabled }),
  );
}
