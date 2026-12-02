import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { useEffect } from "react";
import type { ApiError, CourseSearchResult } from "@/api";
import { LoadingLine } from "@/components/states/Stepper";
import { moreFailure } from "../lib/failure";
import { isWithinReach, type VisibilityWatcher } from "../lib/scrollRoot";
import { useVisible } from "../useVisible";
import { MoreError } from "./ListStates";

export interface ListFootProps {
  query: UseInfiniteQueryResult<CourseSearchResult, ApiError>;
  /** Sees the end of the list coming, `lookaheadPx` before it is on screen. */
  watcher: VisibilityWatcher;
  lookaheadPx: number;
}

/**
 * The end of the list (CO-13 to CO-15). Coming near it asks for the next 30, with "Loading more
 * courses…" while they load; the pages stop where the search does. A page that fails says so with
 * Retry and is not asked for again by itself, however long the end stays in view (BUG-10). Nothing
 * is asked for while any page of the search is loading, the first of a new search included (CO-14).
 */
export function ListFoot({ query, watcher, lookaheadPx }: ListFootProps) {
  const { ref, visible, element } = useVisible<HTMLDivElement>(watcher);
  const { fetchNextPage, hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError } = query;

  useEffect(() => {
    // The observer's "in view" may predate the page that just landed, so the reach is measured again.
    if (!visible || element === null || !hasNextPage || isFetching || isFetchNextPageError) return;
    if (isWithinReach(element, lookaheadPx)) void fetchNextPage();
  }, [visible, element, lookaheadPx, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);

  return (
    // Never the browser's scroll anchor: held in place while a page is added above it, the end would
    // stay in reach and pull in page after page from one scroll to the end.
    <div className="[overflow-anchor:none]">
      {/* A Retry in flight keeps the failure flag set, so loading is checked first. */}
      {isFetchingNextPage ? (
        <LoadingLine className="min-h-14 px-margin text-small">Loading more courses…</LoadingLine>
      ) : (
        isFetchNextPageError && <MoreError sentence={moreFailure(query.error, new Date(query.errorUpdatedAt))} onRetry={() => void fetchNextPage()} />
      )}
      {hasNextPage && <div ref={ref} aria-hidden="true" className="h-px" />}
    </div>
  );
}
