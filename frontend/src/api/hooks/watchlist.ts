import {
  type QueryClient,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import type { Section } from "@/domain/section";
import { normalizeWatchlistItem, type WatchlistItem, withAlert } from "@/domain/watchlist";
import { useApiClient } from "../useApiClient";
import { addToWatchlist, listWatchlist, removeFromWatchlist, setWatchlistNotify } from "../endpoints/watchlist";
import { type ApiError, isApiError } from "../errors";
import { mutationKeys, queryKeys } from "../queryKeys";
import { ignoreNotFound } from "./util";

/**
 * The watched sections for a term, newest first (WL-01). Seat numbers are the server's stored
 * copy; `dataUpdatedAt` on the result says how old they are, and they are refetched whenever the
 * window regains focus (WL-20).
 */
export function useWatchlist(termCode: string): UseQueryResult<WatchlistItem[], ApiError> {
  const api = useApiClient();
  return useQuery({
    queryKey: queryKeys.watchlist(termCode),
    queryFn: async ({ signal }) => (await listWatchlist(api, termCode, signal)).map(normalizeWatchlistItem),
    refetchOnWindowFocus: "always",
  });
}

export interface AddToWatchlistVariables {
  section: Section;
  termCode: string;
}

/**
 * Watches a section (CO-34). A section already on the list is not an error: it resolves with
 * "alreadyWatching". A full watchlist is a `quota` error whose message is the server's sentence,
 * shown by the cache's toast.
 */
export function useAddToWatchlist(): UseMutationResult<"added" | "alreadyWatching", ApiError, AddToWatchlistVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<"added" | "alreadyWatching", ApiError, AddToWatchlistVariables>({
    mutationFn: async ({ section, termCode }) => {
      try {
        await addToWatchlist(api, { section_id: section.classNumber, course_id: section.courseId, term_code: termCode });
        return "added";
      } catch (error) {
        if (isApiError(error) && error.kind === "conflict") return "alreadyWatching";
        throw error;
      }
    },
    onSuccess: (_outcome, { termCode }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.watchlist(termCode) });
    },
  });
}

function replaceItem(queryClient: QueryClient, termCode: string, itemId: number, update: (item: WatchlistItem) => WatchlistItem) {
  queryClient.setQueryData<WatchlistItem[]>(queryKeys.watchlist(termCode), (items) =>
    items?.map((item) => (item.id === itemId ? update(item) : item)),
  );
}

/** Refetch after the last watchlist change settles, so an earlier refetch cannot undo a later change (WL-19). */
function settleWatchlistEdit(queryClient: QueryClient, termCode: string): void {
  if (queryClient.isMutating({ mutationKey: mutationKeys.watchlistEdit() }) === 1) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.watchlist(termCode) });
  }
}

export interface RemoveFromWatchlistVariables {
  itemId: number;
  termCode: string;
}

/**
 * Removes a watched section (ask first: an alert may be armed). The card leaves the list when the
 * server confirms (WL-18); one that is already gone counts as removed.
 */
export function useRemoveFromWatchlist(): UseMutationResult<void, ApiError, RemoveFromWatchlistVariables> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, RemoveFromWatchlistVariables>({
    mutationKey: mutationKeys.watchlistEdit(),
    mutationFn: ({ itemId }) => ignoreNotFound(removeFromWatchlist(api, itemId)),
    onMutate: ({ termCode }) => queryClient.cancelQueries({ queryKey: queryKeys.watchlist(termCode) }),
    onSuccess: (_result, { itemId, termCode }) => {
      queryClient.setQueryData<WatchlistItem[]>(queryKeys.watchlist(termCode), (items) =>
        items?.filter((item) => item.id !== itemId),
      );
    },
    onSettled: (_result, _error, { termCode }) => settleWatchlistEdit(queryClient, termCode),
  });
}

export interface SetNotifyVariables {
  itemId: number;
  enabled: boolean;
  termCode: string;
}

/**
 * Arms or disarms a seat alert (WL-14, WL-15). Optimistic: the card changes at once and goes back
 * if the server refuses, with the cache's error toast.
 */
export function useSetNotify(): UseMutationResult<void, ApiError, SetNotifyVariables, WatchlistItem | undefined> {
  const api = useApiClient();
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, SetNotifyVariables, WatchlistItem | undefined>({
    mutationKey: mutationKeys.watchlistEdit(),
    mutationFn: async ({ itemId, enabled }) => {
      await setWatchlistNotify(api, itemId, enabled);
    },
    onMutate: async ({ itemId, enabled, termCode }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.watchlist(termCode) });
      const previous = queryClient
        .getQueryData<WatchlistItem[]>(queryKeys.watchlist(termCode))
        ?.find((item) => item.id === itemId);
      replaceItem(queryClient, termCode, itemId, (item) => withAlert(item, enabled));
      return previous;
    },
    onError: (_error, { itemId, termCode }, previous) => {
      if (previous !== undefined) replaceItem(queryClient, termCode, itemId, () => previous);
    },
    onSettled: (_result, _error, { termCode }) => settleWatchlistEdit(queryClient, termCode),
  });
}
