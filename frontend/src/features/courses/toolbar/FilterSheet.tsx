import { DisabledReason } from "@/components/common/DisabledReason";
import { FilterIcon } from "@/components/common/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import type { CourseSearchState } from "../useCourseSearchParams";
import { FilterGroups } from "./FilterGroups";

export interface FilterSheetProps {
  search: CourseSearchState;
  /** Matches for the search, for the sheet's button; null while it loads. */
  total: number | null;
}

/**
 * The phone's filters (DESIGN-SPEC e, Sheet; `courses-mobile-filters`): "Filters · none" opens a
 * bottom sheet of the same groups. A choice searches at once (CO-08); the sheet's own button closes it
 * with the count it will show. The button is marked while any filter is on and says how many (CO-04).
 */
export function FilterSheet({ search, total }: FilterSheetProps) {
  const count = search.activeFilterCount;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="secondary" className={cn(count > 0 && "border-ink")}>
          <FilterIcon />
          Filters{" "}
          <span className={count > 0 ? "font-mono tabular" : "text-subtle"}>· {count > 0 ? count : "none"}</span>
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>Filters</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 overflow-y-auto p-4">
          <FilterGroups params={search.params} update={search.update} layout="sheet" />
        </div>
        <SheetFooter>
          {count > 0 ? (
            <Button variant="link" onClick={search.clearFilters}>
              Clear all
            </Button>
          ) : (
            <DisabledReason reason="Nothing to clear">
              <Button variant="link" disabled>
                Clear all
              </Button>
            </DisabledReason>
          )}
          <SheetClose asChild>
            <Button className="ml-auto">{total === null ? "Show courses" : `Show ${plural(total, "course")}`}</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
