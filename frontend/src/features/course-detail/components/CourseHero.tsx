import { type CSSProperties, Fragment, type ReactNode } from "react";
import type { Term } from "@/api";
import type { Course } from "@/domain/course";
import type { Section } from "@/domain/section";
import { StatusMark } from "@/components/common/StatusBadge";
import { type CourseSlot, sectionCode } from "@/features/course-kit";
import { formatCount } from "@/lib/format";
import type { CoursePlacement } from "../lib/placement";
import { typeCounts } from "../lib/sectionFacts";
import type { SectionHighlight } from "../sectionHighlight";
import { MeetingField } from "./MeetingField";

export interface CourseHeroProps {
  course: Course;
  sections: readonly Section[];
  term: Term;
  placement: CoursePlacement | null;
  highlight: SectionHighlight;
}

/** The header's colours: a course colour by its tokens, which the page sheet swaps at night. */
function colourStyle(slot: CourseSlot): CSSProperties & Record<"--cf" | "--cd", string> {
  return { "--cf": `var(--c${slot})`, "--cd": `var(--c${slot}-deep)` };
}

function Fact({ term, children }: { term: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** "In Plan A", on one line: a long name ends in an ellipsis, whole in the tooltip and the text. */
function PlanName({ name }: { name: string }) {
  return (
    <span className="block truncate" title={`In ${name}`}>
      In {name}
    </span>
  );
}

/** "4 lectures, 4 tutorials, 1 test", the figures in mono. */
function OfferingFact({ sections }: { sections: readonly Section[] }) {
  if (sections.length === 0) {
    return (
      // The status word's own size and weight (DESIGN-SPEC e, Status), in the header's ink.
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-dense font-medium">
        <StatusMark tone="unknown" />
        Not offered
      </span>
    );
  }
  return (
    <>
      {typeCounts(sections).map(({ count, word }, index) => (
        <Fragment key={word}>
          {index > 0 && ", "}
          <span className="whitespace-nowrap">
            <span className="font-mono text-data tabular">{formatCount(count)}</span> {word}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/**
 * The course's header (DESIGN-SPEC f, Course; m.4): the code at display size over the title, the
 * facts (breadth, credits, UW Flow reviews, what runs this term, what is in the plan) and the meeting
 * field. It is printed in the course's colour when the course is in the student's plan, and plain
 * (sunken ground, ink) when it is in none, because a course colour means "in your schedule".
 */
export function CourseHero({ course, sections, term, placement, highlight }: CourseHeroProps) {
  const planned = new Set(placement?.sections.map((section) => section.classNumber));
  const caption =
    sections.length === 0
      ? `No ${term.label} sections, so there are no hours to light.`
      : placement === null
        ? "When it meets, Mon to Fri, 08:00 to 20:00. Point at any section to light its hours."
        : `When it meets, Mon to Fri, 08:00 to 20:00. Your ${placement.scheduleName} sections are solid; point at any section to light its hours.`;
  return (
    <div className="cd-hero" data-coloured={placement === null ? undefined : true} style={placement === null ? undefined : colourStyle(placement.slot)}>
      <div className="cd-hero__text">
        <h1>
          <span className="cd-hero__code">{course.id}</span>
          {course.title !== null && (
            <>
              {" "}
              <span className="cd-hero__title">{course.title}</span>
            </>
          )}
        </h1>
        <dl className="cd-facts">
          {course.breadth !== null && <Fact term="Breadth">{course.breadth}</Fact>}
          {course.credits !== null && (
            <Fact term="Credits">
              <span className="font-mono text-data tabular">{course.credits}</span>
            </Fact>
          )}
          <Fact term="Reviews">
            {course.reviewCount > 0 ? (
              <>
                <span className="font-mono text-data tabular">{formatCount(course.reviewCount)}</span> on UW Flow
              </>
            ) : (
              "None on UW Flow yet"
            )}
          </Fact>
          <Fact term={term.label}>
            <OfferingFact sections={sections} />
          </Fact>
          {placement !== null && <Fact term={<PlanName name={placement.scheduleName} />}>{placement.sections.map(sectionCode).join(", ")}</Fact>}
        </dl>
      </div>
      <MeetingField sections={sections} planned={planned} highlight={highlight} caption={caption} />
    </div>
  );
}
