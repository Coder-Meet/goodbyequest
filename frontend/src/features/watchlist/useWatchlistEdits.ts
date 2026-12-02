import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { type ApiError, isApiError, mutationKeys, queryKeys, useApiClient, useRemoveFromWatchlist, userMessage } from "@/api";
// The data layer's `useSetNotify` toasts a failure with a sentence that names no section and offers
// no Retry. Until it can be told to stay quiet, the page sends
// the same request itself and words each outcome, as the course kit does for Watch.
import { setWatchlistNotify } from "@/api/endpoints/watchlist";
import { type WatchlistItem, withAlert } from "@/domain/watchlist";
import { sectionName } from "@/features/course-kit";
import { notify } from "@/lib/notify";
import { alertOffToast, alertOnToast, alertFailedToast, removedToast } from "./copy";

/** What is on its way for a row: its controls are off until it settles (WL-15, WL-19). */
export type PendingEdit = "turningOn" | "turningOff" | "removing";

/**
 * The server's coded refusals to turn an alert on, which a retry cannot change: an account with no
 * email address yet (409), and a watch whose term has finished or is not offered (400). Each comes
 * with a sentence written for the student, which is what the toast says.
 */
const FINAL_REFUSALS: ReadonlySet<string> = new Set(["no_email_address", "term_finished", "term_unknown"]);

/** The server's own sentence for a refusal Retry cannot get past, or null for any other failure. */
function finalRefusal(error: unknown): string | null {
  return isApiError(error) && error.code !== undefined && FINAL_REFUSALS.has(error.code) ? userMessage(error) : null;
}

/** One toast per row for its alert: a later outcome replaces or clears the one before. */
const alertToastId = (itemId: number) => `watchlist-alert-${itemId}`;

interface SetAlertVariables {
  item: WatchlistItem;
  enabled: boolean;
  termCode: string;
}

/**
 * Refetches the list once the last watchlist change has settled, never in between, so an answer
 * read before a later change cannot undo it on screen (WL-19). The data layer's own watchlist
 * mutations share the key, so they count too.
 */
function refetchAfterLastEdit(queryClient: QueryClient, termCode: string): void {
  if (queryClient.isMutating({ mutationKey: mutationKeys.watchlistEdit() }) === 1) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.watchlist(termCode) });
  }
}

export interface WatchlistEdits {
  pendingEdit: (itemId: number) => PendingEdit | undefined;
  /**
   * Turns a row's alert on or off and says how it went, with Retry on a failure (WL-14, WL-15). A
   * second call while the row has a change on its way is ignored, so a double click sends one request.
   */
  toggleAlert: (item: WatchlistItem, enabled: boolean) => void;
  /**
   * Sends one alert change without a toast, for callers that word several at once. Resolves false
   * when the row already had a change on its way, and rejects when the server refuses.
   */
  setAlert: (item: WatchlistItem, enabled: boolean, termCode: string) => Promise<boolean>;
  /**
   * Takes a section off the term's watchlist (WL-18). Resolves true once it is gone, false when the
   * row already had a change on its way (nothing was sent), and rejects when it fails, with the data
   * layer's toast, so the confirmation can stay open; the row stays too.
   */
  stopWatching: (item: WatchlistItem) => Promise<boolean>;
}

/** The watchlist page's changes to its rows, each tracked per row so its controls are off meanwhile. */
export function useWatchlistEdits(termCode: string): WatchlistEdits {
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { mutateAsync: removeItem } = useRemoveFromWatchlist();

  // The ref answers at once, before React has rendered the disabled control (a double click's
  // second click arrives that fast); the state draws it.
  const inFlight = useRef(new Map<number, PendingEdit>());
  const [pending, setPending] = useState<ReadonlyMap<number, PendingEdit>>(() => new Map());
  const begin = useCallback((itemId: number, edit: PendingEdit): boolean => {
    if (inFlight.current.has(itemId)) return false;
    inFlight.current.set(itemId, edit);
    setPending(new Map(inFlight.current));
    return true;
  }, []);
  const end = useCallback((itemId: number) => {
    inFlight.current.delete(itemId);
    setPending(new Map(inFlight.current));
  }, []);

  const { mutateAsync: sendAlert } = useMutation<void, ApiError, SetAlertVariables>({
    mutationKey: mutationKeys.watchlistEdit(),
    mutationFn: async ({ item, enabled }) => {
      await setWatchlistNotify(api, item.id, enabled);
    },
    // A focus refetch that started before this change must not land after it and flip the alert back.
    onMutate: ({ termCode: term }) => queryClient.cancelQueries({ queryKey: queryKeys.watchlist(term) }),
    onSuccess: (_result, { item, enabled, termCode: term }) => {
      queryClient.setQueryData<WatchlistItem[]>(queryKeys.watchlist(term), (items) =>
        items?.map((current) => (current.id === item.id ? withAlert(current, enabled) : current)),
      );
    },
    onSettled: (_result, _error, { termCode: term }) => refetchAfterLastEdit(queryClient, term),
    meta: { silent: true },
  });

  const setAlert = useCallback(
    async (item: WatchlistItem, enabled: boolean, term: string): Promise<boolean> => {
      if (!begin(item.id, enabled ? "turningOn" : "turningOff")) return false;
      try {
        await sendAlert({ item, enabled, termCode: term });
        return true;
      } finally {
        end(item.id);
      }
    },
    [begin, end, sendAlert],
  );

  const toggleAlert = useCallback(
    (item: WatchlistItem, enabled: boolean) => {
      const name = sectionName(item.section);
      const id = alertToastId(item.id);
      setAlert(item, enabled, termCode).then(
        (sent) => {
          if (!sent) return;
          // An earlier failure for this row is no longer true.
          notify.dismiss(id);
          notify.success(enabled ? alertOnToast(name) : alertOffToast(name));
        },
        (error: unknown) => {
          const refusal = finalRefusal(error);
          if (refusal !== null) notify.error(refusal, { id });
          else notify.error(alertFailedToast(name, enabled), { id, action: { label: "Retry", onClick: () => toggleAlert(item, enabled) } });
        },
      );
    },
    [setAlert, termCode],
  );

  const stopWatching = useCallback(
    async (item: WatchlistItem): Promise<boolean> => {
      if (!begin(item.id, "removing")) return false;
      try {
        await removeItem({ itemId: item.id, termCode });
        notify.success(removedToast(sectionName(item.section)));
        return true;
      } finally {
        end(item.id);
      }
    },
    [begin, end, removeItem, termCode],
  );

  const pendingEdit = useCallback((itemId: number) => pending.get(itemId), [pending]);

  return { pendingEdit, toggleAlert, setAlert, stopWatching };
}
