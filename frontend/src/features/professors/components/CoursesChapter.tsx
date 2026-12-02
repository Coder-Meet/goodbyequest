import type { CSSProperties } from "react";
import type { Term } from "@/api";
import { ChevronRightIcon } from "@/components/common/icons";
import type { Professor } from "@/domain/professor";
import { type CourseSlot, CourseCodeLink, useActivePlan } from "@/features/course-kit";
import { coursesNote, type Who } from "../lib/copy";
import { type PlannedCourse, plannedCourse } from "../lib/summary";
import { Chapter } from "./Chapter";

/** A course colour by its tokens: the field and its deep. */
function swatchStyle(slot: CourseSlot): CSSProperties & Record<"--cf" | "--cd", string> {
  return { "--cf": `var(--c${slot})`, "--cd": `var(--c${slot}-deep)` };
}

/** Joins a phrase's words with no-break spaces, so it never wraps inside. */
const unbroken = (phrase: string) => phrase.replaceAll(" ", "\u00a0");

/**
 * "In Plan A · LEC 001, TUT 101", after the course's colour. A long line wraps after the plan's name
 * or a comma, never after the "·" or inside a section's code.
 */
function InPlan({ planned }: { planned: PlannedCourse }) {
  return (
    <span className="inline-flex items-start gap-1.5 text-dense font-medium">
      <i aria-hidden="true" className="pf-swatch" style={swatchStyle(planned.slot)} />
      In {planned.scheduleName} {planned.sections.map((section, index) => `${index === 0 ? "·\u00a0" : ", "}${unbroken(section)}`)}
    </span>
  );
}

/**
 * The courses the professor has UW Flow reviews for (PR-07): a ruled sheet of rows, each opening its
 * course, with "In Plan A" and the planned sections when the course is in the student's active plan.
 */
export function CoursesChapter({ professor, who, term }: { professor: Professor; who: Who; term: Term }) {
  const { plan } = useActivePlan(term);
  return (
    <Chapter id="taught" title="Courses" note={coursesNote(who, term.label)}>
      <ul className="pf-courses">
        {professor.courses.map((course) => {
          const planned = plannedCourse(plan, course.id);
          return (
            <li key={course.id} className="pf-crow">
              <CourseCodeLink courseId={course.id} className="pf-crow__code" />
              <span className={course.title === null ? "truncate text-subtle" : "truncate"}>{course.title ?? "No title on UW Flow"}</span>
              <span className="pf-crow__plan">{planned !== null && <InPlan planned={planned} />}</span>
              <ChevronRightIcon size={16} className="text-subtle" />
            </li>
          );
        })}
      </ul>
    </Chapter>
  );
}
