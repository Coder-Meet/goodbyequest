import { useQueries } from "@tanstack/react-query";
import { queryKeys, type Term, useApiClient } from "@/api";
// The data layer exports the watchlist as one hook per term, which cannot be called for a list of
// terms. Until it exports the query's options, the same query is
// written here: same key, same request, same normalising, so both share one cache entry.
import { listWatchlist } from "@/api/endpoints/watchlist";
import { normalizeWatchlistItem, type WatchlistItem } from "@/domain/watchlist";

export interface TermAlerts {
  term: Term;
  /** The term's sections whose alert is on. */
  armed: WatchlistItem[];
}

type AlertsInEveryTerm =
  | { status: "loading" }
  | { status: "error"; error: unknown; retry: () => void; retrying: boolean }
  | { status: "ready"; terms: TermAlerts[] };

/**
 * The alerts that are on in every posted term, for the unsubscribe prompt (WL-21): the alert
 * emails come from every term a student set one in, not only the term on screen.
 */
export function useAlertsInEveryTerm(terms: readonly Term[]): AlertsInEveryTerm {
  const api = useApiClient();
  const results = useQueries({
    queries: terms.map((term) => ({
      queryKey: queryKeys.watchlist(term.code),
      queryFn: async ({ signal }: { signal: AbortSignal }) => (await listWatchlist(api, term.code, signal)).map(normalizeWatchlistItem),
    })),
  });

  const failed = results.find((result) => result.data === undefined && result.isError);
  if (failed !== undefined) {
    const retry = () => {
      for (const result of results) if (result.data === undefined) void result.refetch();
    };
    return { status: "error", error: failed.error, retry, retrying: results.some((result) => result.isFetching) };
  }
  const loaded: TermAlerts[] = [];
  for (const [index, term] of terms.entries()) {
    const items = results[index]?.data;
    if (items === undefined) return { status: "loading" };
    loaded.push({ term, armed: items.filter((item) => item.alert === "armed") });
  }
  return { status: "ready", terms: loaded };
}
