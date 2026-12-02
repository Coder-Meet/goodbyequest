import { useState } from "react";
import type { Term } from "@/api";
import type { CourseDetail } from "@/domain/course";
import { RATING_KINDS, useActivePlan } from "@/features/course-kit";
import { PageOfflineStrip } from "@/shell/PageOfflineStrip";
import { type AnchorItem, AnchorStrip } from "./components/AnchorStrip";
import { CourseHead } from "./components/CourseHead";
import { CourseHero } from "./components/CourseHero";
import { CourseIntro } from "./components/CourseIntro";
import { MoreCoursesChapter } from "./components/MoreCoursesChapter";
import { NotOfferedBanner } from "./components/NotOfferedBanner";
import { ProfessorsChapter } from "./components/ProfessorsChapter";
import { RatingsChapter } from "./components/RatingsChapter";
import { RequirementsChapter } from "./components/RequirementsChapter";
import { ReviewsChapter } from "./components/ReviewsChapter";
import { SeatsFreshness } from "./components/SeatsFreshness";
import { SectionsChapter } from "./components/SectionsChapter";
import { placementOf } from "./lib/placement";
import { courseTeachers } from "./lib/professors";
import { requirementsOf } from "./lib/requirements";
import { createSectionHighlight } from "./sectionHighlight";
import { useCourseSeats } from "./useCourseSeats";

export interface CourseViewProps {
  detail: CourseDetail;
  term: Term;
  /** When the detail was fetched, for the offline strip. */
  dataUpdatedAt: number;
}

/**
 * The course page with its data (map 2.8; DESIGN-SPEC f, Course): the head, the header, "Not offered"
 * when the term has no sections, the description, the anchor strip, then one chapter for each kind of
 * data the course has. A chapter with nothing to show is left out, and so is its anchor (map 5.10).
 * Actions use the course's id as the response gives it, never the address's spelling (CD-25).
 */
export function CourseView({ detail, term, dataUpdatedAt }: CourseViewProps) {
  const { course, sections, reviews, relatedCourses } = detail;
  const [highlight] = useState(createSectionHighlight);
  const seats = useCourseSeats(course.id, term, { enabled: sections.length > 0 });
  const placement = placementOf(useActivePlan(term).plan, course.id);
  const requirements = requirementsOf(course);
  const teachers = courseTeachers(detail.professors);
  const rated = RATING_KINDS.some((kind) => course.ratings[kind] !== null);

  const anchors: AnchorItem[] = [];
  if (sections.length > 0) anchors.push({ id: "sections", label: "Sections", count: sections.length });
  if (requirements.length > 0) anchors.push({ id: "requirements", label: "Requirements" });
  if (rated) anchors.push({ id: "ratings", label: "Ratings" });
  if (teachers.named.length > 0) anchors.push({ id: "professors", label: "Professors", count: teachers.named.length });
  if (reviews.length > 0) anchors.push({ id: "reviews", label: "Reviews", count: reviews.length });
  if (relatedCourses.length > 0) anchors.push({ id: "more", label: `More ${course.subject} courses`, count: relatedCourses.length });

  return (
    <>
      <CourseHead code={course.id} actions={sections.length > 0 ? <SeatsFreshness seats={seats} place="head" className="max-tablet:hidden" /> : undefined} />
      <PageOfflineStrip dataUpdatedAt={dataUpdatedAt} />
      <CourseHero course={course} sections={sections} term={term} placement={placement} highlight={highlight} />
      {sections.length === 0 && <NotOfferedBanner courseId={course.id} term={term} />}
      <CourseIntro course={course} />
      {anchors.length > 0 && <AnchorStrip items={anchors} />}
      <div className="pb-16">
        {sections.length > 0 && <SectionsChapter course={course} sections={sections} term={term} seats={seats} highlight={highlight} />}
        {requirements.length > 0 && <RequirementsChapter requirements={requirements} />}
        {rated && <RatingsChapter course={course} />}
        {teachers.named.length > 0 && (
          <ProfessorsChapter courseId={course.id} professors={teachers.named} unnamedRatings={teachers.unnamedRatings} termLabel={term.label} />
        )}
        {reviews.length > 0 && <ReviewsChapter reviews={reviews} />}
        {relatedCourses.length > 0 && <MoreCoursesChapter subject={course.subject} courses={relatedCourses} />}
      </div>
    </>
  );
}
