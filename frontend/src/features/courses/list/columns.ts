import type { CourseSlot } from "@/features/course-kit";
import { cn } from "@/lib/cn";

/**
 * The course list's columns (DESIGN-SPEC d.3): code 96, course 1fr, Liked 52, Easy 52, Useful 60,
 * Reviews 72, sections 250. The spec measures the desktop only; from 768 to 1023px the reviews go,
 * the rest narrows and the sections take 200, so a title keeps 184px at 768 (the summary puts
 * "Show all 9" under its words when the two do not fit side by side). Under 768px a course is three
 * lines (code and ratings, title, sections), so there are no columns.
 */
export const COURSE_COLUMNS = cn(
  "grid gap-x-3 px-margin",
  "max-tablet:grid-cols-[minmax(0,1fr)_auto] max-tablet:gap-y-0.5",
  "tablet:grid-cols-[84px_minmax(0,1fr)_44px_44px_48px_200px]",
  "lg:grid-cols-[theme(spacing.code-col)_minmax(0,1fr)_52px_52px_60px_72px_250px]",
);

/** The reviews column, which only the widest layout has room for. */
export const REVIEWS_COLUMN = "max-lg:hidden";

/**
 * The box round a course's section table. On phones it starts with the row's text. From 768px it
 * spans the row between the page margins, and never less than the table needs (`min-w-min`, the
 * course kit's fixed columns): where the row is narrower than that, the margins give way evenly
 * instead of the table pushing the page sideways.
 */
export const SECTIONS_FRAME = cn(
  "pb-2 max-tablet:ml-[calc(var(--margin)+2px)] max-tablet:mr-margin",
  "tablet:mx-auto tablet:w-[calc(100%-2*var(--margin))] tablet:min-w-min",
);

/**
 * The section table inside that box: from 768px it starts under the course's title, past the code
 * column, as `courses.html` draws it, unless the table needs that room; then the indent gives way
 * first, so the table ends at the margin and never runs past the row (at 1024px, for one).
 */
export const SECTIONS_TABLE = cn(
  "tablet:ml-auto tablet:min-w-min",
  "tablet:w-[calc(100%-84px-12px)] lg:w-[calc(100%-theme(spacing.code-col)-12px)]",
);

/**
 * A course row's height before its sections load, which the windowed list assumes for a row it has
 * not drawn yet (ruling 13k): 61px from 768px, 89px on phones, as measured in the demo build.
 */
export const ROW_ESTIMATE_PX = { regular: 61, compact: 89 } as const;

/**
 * A course in the active plan carries a 6px edge in its course colour, closed by a 1px line in its
 * deep colour (DESIGN-SPEC e, Course row). Spelled out so Tailwind sees every class.
 */
export const PLANNED_COURSE_EDGE: Readonly<Record<CourseSlot, string>> = {
  1: "bg-c1 border-c1-deep",
  2: "bg-c2 border-c2-deep",
  3: "bg-c3 border-c3-deep",
  4: "bg-c4 border-c4-deep",
  5: "bg-c5 border-c5-deep",
  6: "bg-c6 border-c6-deep",
  7: "bg-c7 border-c7-deep",
  8: "bg-c8 border-c8-deep",
};
