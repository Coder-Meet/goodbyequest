import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { CourseSearchParams } from "@/api";
import { useDebouncedValue } from "@/lib/hooks/useDebouncedValue";
import { activeFilterCount, type FilterKey, readSearchParams, withoutFilter, withoutFilters, writeSearchParams } from "./lib/searchParams";

/** Typing runs a search this long after the last keystroke (CO-02). */
export const SEARCH_DEBOUNCE_MS = 400;

export type FilterChange = Partial<Omit<CourseSearchParams, "q">>;

export interface CourseSearchState {
  /** The search that runs: the address's, with the text as it stood after the last pause. */
  params: CourseSearchParams;
  /** What the search box shows; it follows every keystroke. */
  draft: string;
  setDraft: (text: string) => void;
  /** Runs the search for the text now, without waiting for the pause (Enter). */
  commitDraft: () => void;
  /** Changes filters or the sort at once (CO-08), taking any text still being typed with it. */
  update: (change: FilterChange) => void;
  removeFilter: (key: FilterKey) => void;
  /** Every filter and the sort back to their defaults; the text stays (CO-10). */
  clearFilters: () => void;
  activeFilterCount: number;
}

/**
 * The explorer's search, kept in the address (CO-19, map 1.3): `useCourseSearch` reads `params`. The
 * text reaches the address 400 ms after the last keystroke (CO-02); filters and the sort go at once.
 * Each change replaces the history entry, so Back leaves the explorer instead of undoing a keystroke;
 * opening a course pushes. When the address changes from outside (a link, Back), the box follows.
 */
export function useCourseSearchParams(): CourseSearchState {
  const [address, setAddress] = useSearchParams();
  const params = useMemo(() => readSearchParams(address), [address]);
  const [draft, setDraftText] = useState(params.q);
  const settled = useDebouncedValue(draft, SEARCH_DEBOUNCE_MS);
  // The text this hook last put in the address, so its own writes are not taken for outside changes.
  const written = useRef(params.q);
  // The address's text at the last check. The router applies a write in a transition, so for a
  // moment after one the address still holds the old text; only a change of it can come from outside.
  const seen = useRef(params.q);

  const write = useCallback(
    (next: (current: CourseSearchParams) => CourseSearchParams) => {
      setAddress(
        (current) => {
          const changed = next(readSearchParams(current));
          written.current = changed.q;
          return writeSearchParams(current, changed);
        },
        { replace: true },
      );
    },
    [setAddress],
  );

  useEffect(() => {
    if (params.q !== seen.current) {
      seen.current = params.q;
      if (params.q !== written.current) {
        written.current = params.q;
        setDraftText(params.q);
        return;
      }
    }
    // Only once the typing has paused: a debounced value older than the box must not overwrite it.
    if (settled === draft && settled !== written.current) write((current) => ({ ...current, q: settled }));
  }, [settled, draft, params.q, write]);

  const commitDraft = useCallback(() => write((current) => ({ ...current, q: draft })), [write, draft]);
  const update = useCallback((change: FilterChange) => write((current) => ({ ...current, ...change, q: draft })), [write, draft]);
  const removeFilter = useCallback((key: FilterKey) => write((current) => withoutFilter({ ...current, q: draft }, key)), [write, draft]);
  const clearFilters = useCallback(() => write((current) => withoutFilters({ ...current, q: draft })), [write, draft]);

  return {
    params,
    draft,
    setDraft: setDraftText,
    commitDraft,
    update,
    removeFilter,
    clearFilters,
    activeFilterCount: activeFilterCount(params),
  };
}
