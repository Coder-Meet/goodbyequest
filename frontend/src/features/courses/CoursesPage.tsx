import { useCallback } from "react";
import { type Term, useCourseSearch, useSelectedTerm } from "@/api";
import { PageHeader } from "@/components/common/PageHeader";
import { type CourseSlot, useActivePlan } from "@/features/course-kit";
import { formatCount } from "@/lib/format";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { PageOfflineStrip } from "@/shell/PageOfflineStrip";
import { CourseList } from "./list/CourseList";
import { ExplorerToolbar } from "./toolbar/ExplorerToolbar";
import { useCourseSearchParams } from "./useCourseSearchParams";
import { useExplorerPosition } from "./useExplorerPosition";

/** Under 768px the page takes the phone's layout (DESIGN-SPEC d.4). */
const PHONE = "(max-width: 767px)";

/**
 * The course explorer (`/app/courses`; map 2.6, CO-01 to CO-37; `courses.html`): search, filters and
 * sort kept in the address, the results page by page, and each course's sections for the selected term
 * with seats, add to schedule and watch. Coming back to it from a course finds it as it was.
 */
export function Component() {
  const term = useSelectedTerm();
  // The term gate holds every /app page until the term is resolved, so this is never null on screen.
  return term === null ? null : <CourseExplorer term={term} />;
}

function CourseExplorer({ term }: { term: Term }) {
  const search = useCourseSearchParams();
  const query = useCourseSearch(search.params, term.code);
  // The total and the place to return to belong to this search's own answer, never the previous one's.
  const total = query.data !== undefined && !query.isPlaceholderData ? query.data.total : null;
  const position = useExplorerPosition(total !== null);
  const compact = useMediaQuery(PHONE);
  const { plan } = useActivePlan(term);

  const plannedSlotOf = useCallback(
    (courseId: string): CourseSlot | null =>
      plan !== null && plan.sections.some((section) => section.courseId === courseId) ? plan.slotOf(courseId) : null,
    [plan],
  );

  return (
    <div ref={position.rootRef}>
      <PageHeader
        title="Courses"
        aside={
          <>
            <span className="font-mono text-body font-medium text-foreground tabular">{total === null ? "–" : formatCount(total)}</span>
            <span>{term.label}</span>
          </>
        }
        // Phones name the page in the shell's header; the heading stays for screen readers.
        className="max-tablet:min-h-0 max-tablet:border-b-0 max-tablet:p-0 max-tablet:[&_h1]:sr-only max-tablet:[&_h1~div]:hidden"
      />
      <PageOfflineStrip showing="courses" dataUpdatedAt={query.dataUpdatedAt} />
      <ExplorerToolbar search={search} total={total} compact={compact} />
      <CourseList
        query={query}
        search={search}
        term={term}
        expanded={position.expanded}
        onExpandedChange={position.setExpanded}
        plannedSlotOf={plannedSlotOf}
        compact={compact}
        initialScrollTop={position.initialScrollTop}
      />
    </div>
  );
}
