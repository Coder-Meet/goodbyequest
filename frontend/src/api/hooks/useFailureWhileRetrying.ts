import { useState } from "react";

/** What a page needs to know about its query to draw a failure. */
export interface FailureWhileRetrying<Failure> {
  /** The failure to show: the query's error, or the last one while a retry of it runs. */
  failure: Failure | null;
  /** A retry of that failure is on its way: Retry shows as busy and cannot be pressed again. */
  retrying: boolean;
}

/**
 * A failed query's error, kept while a retry runs. TanStack Query 5 puts a query that has no data
 * back to `pending` (error null) when it fetches again, so a page would swap its failure for its
 * loader the moment Retry is pressed and its Retry could never show as busy. With this the failure
 * stays on screen, Retry busy, until the retry settles (DESIGN-SPEC e, Button: loading).
 */
export function useFailureWhileRetrying<Failure>(query: { error: Failure | null; isFetching: boolean }): FailureWhileRetrying<Failure> {
  const [last, setLast] = useState<Failure | null>(query.error);
  if (query.error !== null && query.error !== last) setLast(query.error);
  // A fetch that settled without an error is a success: a later background refetch has no failure to show.
  if (query.error === null && !query.isFetching && last !== null) setLast(null);
  if (query.error !== null) return { failure: query.error, retrying: query.isFetching };
  return last !== null && query.isFetching ? { failure: last, retrying: true } : { failure: null, retrying: false };
}
