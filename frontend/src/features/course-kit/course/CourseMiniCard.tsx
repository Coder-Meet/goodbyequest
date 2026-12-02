import { ArrowRightIcon } from "@/components/common/icons";
import { linkDrawClassName } from "@/components/common/Links";
import type { CourseSummary } from "@/domain/course";
import { cn } from "@/lib/cn";
import { RATING_KINDS } from "../lib/ratings";
import { RatingBadge } from "../rating/RatingBadge";
import { CourseCodeLink } from "./CourseCodeLink";

export interface CourseMiniCardProps {
  course: Pick<CourseSummary, "id" | "title" | "breadth" | "ratings">;
  className?: string;
}

/**
 * A course in brief (DESIGN-SPEC e, Message: the course chip's preview): the code and its breadth,
 * the title, the three ratings over hairlines, and "View details" to the course's page. 280px, opened
 * by a 2px ink rule. It is the card only: the page that shows it floats it (a chip's popover in chat)
 * or places it in a list.
 */
export function CourseMiniCard({ course, className }: CourseMiniCardProps) {
  return (
    <article
      aria-label={course.title === null ? course.id : `${course.id} ${course.title}`}
      className={cn("grid w-[280px] max-w-full gap-2 border-t-2 border-t-ink bg-popover px-3.5 pb-3.5 pt-3 text-popover-foreground", className)}
    >
      <header className="flex items-baseline justify-between gap-2">
        <b className="font-mono text-data font-semibold tabular">{course.id}</b>
        {course.breadth !== null && <span className="truncate text-small text-muted-foreground">{course.breadth}</span>}
      </header>
      <p className="text-[0.9375rem] font-medium leading-snug">{course.title ?? <span className="text-subtle">No title posted</span>}</p>
      <div className="grid grid-cols-3 border-y border-border">
        {RATING_KINDS.map((kind) => (
          <div key={kind} className="py-2 [&+&]:border-l [&+&]:border-rule-faint [&+&]:pl-2.5">
            <RatingBadge kind={kind} value={course.ratings[kind]} layout="stacked" />
          </div>
        ))}
      </div>
      <CourseCodeLink
        courseId={course.id}
        // On phones this is the only way from a chip's preview to the course: a 44px target (spec j).
        className={cn("hit-44 inline-flex min-h-6 items-center gap-1.5 justify-self-start font-sans text-small font-medium", linkDrawClassName)}
      >
        View details <ArrowRightIcon size={16} /> <span className="sr-only">of {course.id}</span>
      </CourseCodeLink>
    </article>
  );
}
