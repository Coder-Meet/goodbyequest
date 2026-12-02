import { memo, useCallback, useId } from "react";
import { Link } from "react-router-dom";
import { type Term, useCourseSections } from "@/api";
import { routes } from "@/app/routes";
import type { Course } from "@/domain/course";
import { type CourseSlot, RATING_KINDS, RatingBadge, SectionList } from "@/features/course-kit";
import { cn } from "@/lib/cn";
import { formatCount, pluralize } from "@/lib/format";
import type { VisibilityWatcher } from "../lib/scrollRoot";
import { meetingLine } from "../lib/summary";
import { useVisible } from "../useVisible";
import { COURSE_COLUMNS, PLANNED_COURSE_EDGE, REVIEWS_COLUMN, SECTIONS_FRAME, SECTIONS_TABLE } from "./columns";
import { COLLAPSED_SECTIONS, SectionsSummary } from "./SectionsSummary";

export interface CourseRowProps {
  course: Course;
  term: Term;
  /** All of its sections are shown (CO-28). */
  expanded: boolean;
  onExpandedChange: (courseId: string, open: boolean) => void;
  /** Its colour in the active plan, or null when none of its sections is planned. */
  plannedSlot: CourseSlot | null;
  /** Says when the row is in view, which is when it asks for its sections (CO-24, CO-25). */
  watcher: VisibilityWatcher;
  /** Its place in the search's results, from 1, and how many courses the search found. */
  position: number;
  setSize: number;
  /** Measures the drawn row for the windowed list. */
  measureRef: (element: HTMLElement | null) => void;
}

/**
 * One course (DESIGN-SPEC e, Course row; CO-20 to CO-28): its code, its title as the link to its page
 * (CO-23) over a one-line description, the three UW Flow ratings (CO-20 to CO-22), the review count
 * and its sections in a sentence; under it, two of its section rows and the rest behind "Show all".
 * Pointing at the row, or moving into it with the keyboard, swaps the description for when the course
 * meets. The link covers the whole head, so the row is one stop for the keyboard and one click.
 */
export const CourseRow = memo(function CourseRow({ course, term, expanded, onExpandedChange, plannedSlot, watcher, position, setSize, measureRef }: CourseRowProps) {
  const { ref, visible } = useVisible<HTMLElement>(watcher);
  const articleRef = useCallback(
    (element: HTMLElement | null) => {
      ref(element);
      measureRef(element);
    },
    [ref, measureRef],
  );
  const sections = useCourseSections(course.id, term.code, { enabled: visible });
  const titleId = useId();
  const tableId = useId();
  const meets = sections.data === undefined ? null : meetingLine(sections.data);
  const title = course.title ?? course.id;
  const changeExpanded = (open: boolean) => onExpandedChange(course.id, open);

  return (
    <article
      ref={articleRef}
      aria-labelledby={titleId}
      aria-posinset={position}
      aria-setsize={setSize}
      data-course-id={course.id}
      className="relative border-b border-border bg-card"
    >
      {plannedSlot !== null && (
        <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 z-[2] w-1.5 border-r", PLANNED_COURSE_EDGE[plannedSlot])} />
      )}
      <div
        className={cn(
          COURSE_COLUMNS,
          "group relative min-h-[60px] items-center py-2 transition-colors duration-fast ui-hover:bg-muted",
          "max-tablet:min-h-16 max-tablet:py-2.5 max-tablet:pl-[calc(var(--margin)+2px)]",
        )}
      >
        <span
          aria-hidden="true"
          className="self-start whitespace-nowrap pt-0.5 font-mono text-data font-medium tabular transition-colors duration-fast group-has-[:focus-visible]:text-link group-ui-hover:text-link max-tablet:pt-0 max-tablet:text-ui"
        >
          {course.id}
        </span>
        <div className="grid min-w-0 max-tablet:col-span-2 max-tablet:row-start-2">
          <h2 id={titleId} className="text-[0.9375rem] font-medium leading-5 tablet:truncate">
            <Link
              to={routes.course(course.id)}
              className={cn(
                "after:absolute after:inset-0 focus-visible:outline-none",
                "focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
              )}
            >
              <span className="sr-only">{course.id} </span>
              {title}
            </Link>
            {course.credits !== null && (
              <span className="ml-2 font-mono text-small font-normal text-muted-foreground tabular">
                {course.credits} {pluralize(course.credits, "credit")}
              </span>
            )}
          </h2>
          <p
            className={cn(
              "truncate text-dense transition-opacity duration-base ease-settle [grid-area:2/1] max-tablet:hidden",
              meets !== null && "group-has-[:focus-visible]:opacity-0 group-ui-hover:opacity-0",
              course.description === null ? "text-subtle" : "text-muted-foreground",
            )}
          >
            {course.description ?? "No description in the catalogue"}
          </p>
          {meets !== null && (
            <p className="truncate text-dense opacity-0 transition-opacity duration-base ease-settle [grid-area:2/1] group-has-[:focus-visible]:opacity-100 group-ui-hover:opacity-100 max-tablet:hidden">
              {meets}
            </p>
          )}
        </div>
        <span className="col-start-2 row-start-1 flex gap-2.5 justify-self-end tablet:hidden">
          {RATING_KINDS.map((kind) => (
            <RatingBadge key={kind} kind={kind} value={course.ratings[kind]} layout="short" />
          ))}
        </span>
        {RATING_KINDS.map((kind) => (
          <RatingBadge key={kind} kind={kind} value={course.ratings[kind]} className="relative z-[1] justify-self-end max-tablet:hidden" />
        ))}
        <span className={cn("justify-self-end font-mono text-data text-muted-foreground tabular", REVIEWS_COLUMN)}>
          {course.reviewCount > 0 ? (
            <>
              {formatCount(course.reviewCount)}
              <span className="sr-only"> UW Flow reviews</span>
            </>
          ) : (
            <>
              <span aria-hidden="true">–</span>
              <span className="sr-only">No UW Flow reviews</span>
            </>
          )}
        </span>
        <div className="min-w-0 max-tablet:col-span-2 max-tablet:row-start-3 max-tablet:pt-1">
          <SectionsSummary sections={sections} term={term} tableId={tableId} expanded={expanded} onExpandedChange={changeExpanded} />
        </div>
      </div>
      {sections.data !== undefined && sections.data.length > 0 && (
        <div className={SECTIONS_FRAME}>
          <SectionList
            sections={sections.data}
            term={term}
            label={`${course.id} sections`}
            maxVisible={COLLAPSED_SECTIONS}
            expanded={expanded}
            onExpandedChange={changeExpanded}
            toggle="none"
            id={tableId}
            className={SECTIONS_TABLE}
          />
        </div>
      )}
    </article>
  );
});
