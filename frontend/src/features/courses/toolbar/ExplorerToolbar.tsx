import { Button } from "@/components/ui/button";
import type { CourseSearchState } from "../useCourseSearchParams";
import { FilterGroups } from "./FilterGroups";
import { FilterSheet } from "./FilterSheet";
import { ResultCount } from "./ResultCount";
import { SearchBox } from "./SearchBox";
import { SortSelect } from "./SortSelect";

export interface ExplorerToolbarProps {
  search: CourseSearchState;
  /** Matches for the search on screen; null until it has answered. */
  total: number | null;
  /** Under 768px: the filters move into a sheet behind one button. */
  compact: boolean;
}

/**
 * Search, filters, sort and the count (DESIGN-SPEC f, Courses). Wider screens print the filters as
 * two rows of written options with the sort and the count at the end; phones get "Filters · none",
 * the sort and the count on one line. The sort sits outside the filters on both (CO-07).
 */
export function ExplorerToolbar({ search, total, compact }: ExplorerToolbarProps) {
  const sort = <SortSelect value={search.params.sortBy} onChange={(sortBy) => search.update({ sortBy })} variant={compact ? "field" : "bare"} />;
  return (
    <div className="grid gap-3 px-margin pb-3 pt-4 max-tablet:pt-3">
      <SearchBox value={search.draft} onChange={search.setDraft} onCommit={search.commitDraft} compact={compact} />
      {compact ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <FilterSheet search={search} total={total} />
          {sort}
          {/* A line of its own, as drawn: beside the sort it would wrap or not with the sort's word. */}
          <ResultCount total={total} className="basis-full text-right" />
        </div>
      ) : (
        <FilterGroups
          params={search.params}
          update={search.update}
          layout="bar"
          end={
            <>
              {sort}
              <span className="inline-flex items-center gap-2.5">
                <ResultCount total={total} filters={search.activeFilterCount} />
                {search.activeFilterCount > 0 && (
                  <Button variant="link" onClick={search.clearFilters} className="text-small">
                    Clear all filters
                  </Button>
                )}
              </span>
            </>
          }
        />
      )}
    </div>
  );
}
