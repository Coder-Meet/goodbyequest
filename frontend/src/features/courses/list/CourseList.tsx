import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { type ReactElement, useMemo } from "react";
import type { ApiError, CourseSearchResult, Term } from "@/api";
import type { CourseSlot } from "@/features/course-kit";
import { cn } from "@/lib/cn";
import { listFailure } from "../lib/failure";
import { activeFilters, noMatchSentence } from "../lib/searchParams";
import type { CourseSearchState } from "../useCourseSearchParams";
import { useVisibilityWatcher } from "../useVisible";
import { ROW_ESTIMATE_PX } from "./columns";
import { CourseRow } from "./CourseRow";
import { ListFoot } from "./ListFoot";
import { ListError, ListHead, ListLoading, NoResults } from "./ListStates";
import { useRowWindow } from "./useRowWindow";

/**
 * How far ahead of the screen rows and the end of the list count as in view. Rows ask for their
 * sections a little before they scroll in (each request may reach UW's API, so not far); the next page
 * is asked for well before the end comes into sight.
 */
const SECTIONS_LOOKAHEAD = "0px 0px 200px 0px";
const NEXT_PAGE_LOOKAHEAD_PX = 800;
const NEXT_PAGE_LOOKAHEAD = `0px 0px ${NEXT_PAGE_LOOKAHEAD_PX}px 0px`;

export interface CourseListProps {
  query: UseInfiniteQueryResult<CourseSearchResult, ApiError>;
  search: CourseSearchState;
  term: Term;
  expanded: ReadonlySet<string>;
  onExpandedChange: (courseId: string, open: boolean) => void;
  plannedSlotOf: (courseId: string) => CourseSlot | null;
  /** The phone's layout, whose rows are taller. */
  compact: boolean;
  /** Where the scroller will be when the list first shows (the explorer's memory). */
  initialScrollTop: number;
}

/**
 * Stands in for the rows not drawn, at their height, so the list keeps its length. Never the
 * browser's scroll anchor (`overflow-anchor: none`): rows replace it as the view arrives, and a view
 * held to it would move with them.
 */
function Gap({ height }: { height: number }) {
  return <div aria-hidden="true" className="[overflow-anchor:none]" style={{ height }} />;
}

/**
 * The results (DESIGN-SPEC f, Courses; map 5.10, Explorer): opened by the 2px ink rule and the sticky
 * column heads, then the first search loading, its failure with Retry, "No courses found.", or the
 * course rows and the end of the list. A new search keeps the previous rows on screen, dimmed and
 * marked busy, until its own arrive (CO-18); they never mix with it (CO-03, CO-14). Only the rows
 * near the view are drawn (`useRowWindow`), however many pages have loaded.
 */
export function CourseList({ query, search, term, expanded, onExpandedChange, plannedSlotOf, compact, initialScrollTop }: CourseListProps) {
  const sectionsWatcher = useVisibilityWatcher(SECTIONS_LOOKAHEAD);
  const endWatcher = useVisibilityWatcher(NEXT_PAGE_LOOKAHEAD);
  const { data, isPlaceholderData } = query;
  const ids = useMemo(() => data?.courses.map((course) => course.id) ?? [], [data]);
  const rows = useRowWindow(ids, { estimate: compact ? ROW_ESTIMATE_PX.compact : ROW_ESTIMATE_PX.regular, initialScrollTop });

  /** The drawn rows with a gap before each run of them and after the last, in page order. */
  const drawnRows = (result: CourseSearchResult) => {
    const { runs, offsets } = rows;
    const parts: ReactElement[] = [];
    let drawnTo = 0;
    for (const run of runs) {
      const gap = (offsets[run.start] ?? 0) - drawnTo;
      if (gap > 0) parts.push(<Gap key={`gap-${run.start}`} height={gap} />);
      for (let index = run.start; index <= run.end; index += 1) {
        const course = result.courses[index];
        if (course === undefined) continue;
        parts.push(
          <CourseRow
            key={course.id}
            course={course}
            term={term}
            expanded={expanded.has(course.id)}
            onExpandedChange={onExpandedChange}
            plannedSlot={plannedSlotOf(course.id)}
            watcher={sectionsWatcher}
            position={index + 1}
            setSize={result.total}
            measureRef={rows.measureRef}
          />,
        );
      }
      drawnTo = offsets[run.end + 1] ?? drawnTo;
    }
    const rest = (offsets[result.courses.length] ?? 0) - drawnTo;
    if (rest > 0) parts.push(<Gap key="gap-end" height={rest} />);
    return parts;
  };

  const body = () => {
    if (data === undefined) {
      return query.isError ? (
        <ListError sentence={listFailure(query.error, new Date(query.errorUpdatedAt))} onRetry={() => void query.refetch()} />
      ) : (
        <ListLoading />
      );
    }
    if (data.courses.length === 0) {
      // An earlier search that found nothing says nothing about the one on its way.
      if (isPlaceholderData) return <ListLoading />;
      return (
        <NoResults
          sentence={noMatchSentence(search.params, term.label)}
          filters={activeFilters(search.params, term.label)}
          onRemove={search.removeFilter}
          onClearAll={search.clearFilters}
        />
      );
    }
    return (
      <div ref={rows.containerRef} className={cn("transition-opacity duration-base", isPlaceholderData && "opacity-60")}>
        {drawnRows(data)}
        <ListFoot query={query} watcher={endWatcher} lookaheadPx={NEXT_PAGE_LOOKAHEAD_PX} />
      </div>
    );
  };

  return (
    <section aria-label="Courses" aria-busy={isPlaceholderData || undefined} className="border-t-2 border-t-ink">
      <ListHead termLabel={term.label} />
      {body()}
    </section>
  );
}
