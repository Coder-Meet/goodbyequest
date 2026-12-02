import type { Professor } from "@/domain/professor";
import { type ActivePlan, type CourseSlot, sectionCode, sortSections } from "@/features/course-kit";
import { PROFESSOR_RATING_LABELS, readProfessorRating } from "./ratings";

/** UW Flow's three figures, in the order the page prints them. */
export const UW_FLOW_KINDS = ["liked", "clear", "engaging"] as const;

export type RatingSource = "UW Flow" | "RateMyProfessors";

/** At least one of UW Flow's figures is there (PR-05). */
export function hasUwFlowRatings(professor: Pick<Professor, "ratings">): boolean {
  return UW_FLOW_KINDS.some((kind) => professor.ratings[kind] !== null);
}

/** A RateMyProfessors rating or difficulty is there (PR-05). "Would take again" alone is not enough. */
export function hasRmpRatings(professor: Pick<Professor, "rmp">): boolean {
  return professor.rmp.rating !== null || professor.rmp.difficulty !== null;
}

/** One of the two figures printed large in the page's header, one per source. */
export type Headline =
  | { kind: "figure"; source: RatingSource; text: string; label: string; count: number | null }
  | { kind: "none"; source: RatingSource; sentence: string };

const positive = (count: number | null): number | null => (count !== null && count > 0 ? count : null);

/**
 * The header's two figures: UW Flow's Liked (or its first figure there is) and RateMyProfessors'
 * rating, each with the number of ratings behind it when the source gives one above 0 (PR-04). A
 * source with nothing says so in a sentence instead of a blank.
 */
export function headlines(professor: Pick<Professor, "ratings" | "rmp" | "uwflowCount" | "rmpRatingCount">): [Headline, Headline] {
  const flowKind = UW_FLOW_KINDS.find((kind) => professor.ratings[kind] !== null);
  const flowReading = flowKind === undefined ? null : readProfessorRating(flowKind, professor.ratings[flowKind]);
  const flow: Headline =
    flowKind === undefined || flowReading === null
      ? { kind: "none", source: "UW Flow", sentence: "No ratings there yet." }
      : {
          kind: "figure",
          source: "UW Flow",
          text: flowReading.text,
          label: `${PROFESSOR_RATING_LABELS[flowKind]} on UW Flow`,
          count: positive(professor.uwflowCount),
        };

  const rmpReading = readProfessorRating("rmpRating", professor.rmp.rating);
  const rmp: Headline =
    rmpReading === null
      ? {
          kind: "none",
          source: "RateMyProfessors",
          sentence: hasRmpRatings(professor) ? "No overall rating there yet." : "No ratings there yet.",
        }
      : { kind: "figure", source: "RateMyProfessors", text: rmpReading.text, label: "On RateMyProfessors", count: positive(professor.rmpRatingCount) };

  return [flow, rmp];
}

export type ChapterId = "ratings" | "taught" | "reviews";

export interface ChapterLink {
  id: ChapterId;
  label: string;
  /** After the label in the strip: "Courses 3". */
  count?: number;
}

/**
 * The page's chapters, in order, for the anchor strip. A chapter with nothing to show is left out,
 * and so is its link (map 5.10: cards omitted when empty; PR-05, PR-07, PR-08).
 */
export function chaptersOf(professor: Pick<Professor, "ratings" | "rmp" | "courses" | "reviews">): ChapterLink[] {
  const chapters: ChapterLink[] = [];
  if (hasUwFlowRatings(professor) || hasRmpRatings(professor)) chapters.push({ id: "ratings", label: "Ratings" });
  if (professor.courses.length > 0) chapters.push({ id: "taught", label: "Courses", count: professor.courses.length });
  if (professor.reviews.length > 0) chapters.push({ id: "reviews", label: "Reviews", count: professor.reviews.length });
  return chapters;
}

/** A course the student has in the active plan: which schedule, its colour, and its sections ("LEC 001"). */
export interface PlannedCourse {
  scheduleName: string;
  slot: CourseSlot;
  sections: string[];
}

/** Where a course stands in the active plan, or null when it is not in it (or there is no plan). */
export function plannedCourse(plan: ActivePlan | null, courseId: string): PlannedCourse | null {
  if (plan === null) return null;
  const sections = plan.sections.filter((section) => section.courseId === courseId);
  if (sections.length === 0) return null;
  return { scheduleName: plan.schedule.name, slot: plan.slotOf(courseId), sections: sortSections(sections).map(sectionCode) };
}
