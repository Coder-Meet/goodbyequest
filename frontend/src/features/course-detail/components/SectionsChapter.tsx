import { type FocusEvent, type PointerEvent, useState } from "react";
import type { Term } from "@/api";
import type { Course } from "@/domain/course";
import type { Section } from "@/domain/section";
import { SectionList } from "@/features/course-kit";
import { plural } from "@/lib/format";
import { classDates, classDatesSentence, unpostedSentence } from "../lib/sectionFacts";
import type { SectionHighlight } from "../sectionHighlight";
import type { CourseSeats } from "../useCourseSeats";
import { Chapter } from "./Chapter";
import { SeatsFreshness } from "./SeatsFreshness";

/** Rows shown before "Show all" (CD-12). */
const SECTIONS_SHOWN = 4;

/** The class number of the section row an event happened in, if any. */
function rowClassNumber(target: EventTarget | null): number | null {
  const value = target instanceof Element ? target.closest("[data-class-number]")?.getAttribute("data-class-number") : null;
  return value === null || value === undefined ? null : Number(value);
}

/** What the margin note says about the seat counts, by how fresh they are. */
function SeatsNote({ seats }: { seats: CourseSeats }) {
  switch (seats.freshness.kind) {
    case "checking":
      return null;
    case "live":
      return (
        <>
          <span className="max-tablet:hidden">Seat counts sit between the dashed rules. </span>
          Seat counts are at most about 2 minutes old when you open a course.{" "}
        </>
      );
    case "saved":
      return (
        <>
          These are the saved seat counts, not live ones<span className="max-tablet:hidden">, so there are no dashed live rules</span>. Refresh asks UW
          again.{" "}
        </>
      );
  }
}

export interface SectionsChapterProps {
  course: Course;
  sections: readonly Section[];
  term: Term;
  seats: CourseSeats;
  highlight: SectionHighlight;
}

/**
 * The term's sections (CD-12 to CD-16; DESIGN-SPEC f, Course): the kit's grouped table with the live
 * seats between their dashed rules, the first four rows until the student asks for all. Pointing at
 * or focusing a row lights its hours in the header's field.
 */
export function SectionsChapter({ course, sections, term, seats, highlight }: SectionsChapterProps) {
  const [expanded, setExpanded] = useState(false);
  const dates = classDates(sections);
  const unposted = unpostedSentence(sections, term.label);

  const point = (event: PointerEvent) => {
    if (event.pointerType === "mouse") highlight.set(rowClassNumber(event.target));
  };
  const focus = (event: FocusEvent) => highlight.set(rowClassNumber(event.target));
  const clear = () => highlight.set(null);

  return (
    <Chapter
      id="sections"
      title={plural(sections.length, "section")}
      note={
        <p>
          <SeatsNote seats={seats} />
          {dates !== null && `${classDatesSentence(dates)} `}
          {unposted}
        </p>
      }
      aside={
        <>
          <span className="text-small text-muted-foreground max-tablet:hidden">By type, then number</span>
          <SeatsFreshness seats={seats} place="chapter" className="tablet:hidden" />
        </>
      }
    >
      <div onPointerOver={point} onPointerLeave={clear} onFocus={focus} onBlur={clear}>
        <SectionList
          sections={sections}
          term={term}
          label={`${course.id} sections`}
          variant="detail"
          maxVisible={SECTIONS_SHOWN}
          expanded={expanded}
          onExpandedChange={setExpanded}
          live={seats.live}
          refreshing={seats.refreshing}
        />
      </div>
    </Chapter>
  );
}
