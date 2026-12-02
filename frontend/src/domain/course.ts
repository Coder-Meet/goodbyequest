import type { ApiReferencedCourse } from "@/api/schemas/chat";
import type { ApiCourse, ApiCourseDetail, ApiSeatsResponse } from "@/api/schemas/courses";
import { courseSubject } from "./courseId";
import { parseServerDateTime } from "./dates";
import { type CourseProfessor, normalizeCourseProfessor } from "./professor";
import { toRating } from "./ratings";
import { type CourseReview, normalizeCourseReview } from "./reviews";
import { normalizeSection, type Section } from "./section";
import { type Seats, toSeats } from "./seats";
import { blankToNull } from "./text";

/** UW Flow ratings on the 0 to 5 scale. Null means nobody has rated it. */
export interface CourseRatings {
  liked: number | null;
  easy: number | null;
  useful: number | null;
}

/** What a course chip or mini card needs. */
export interface CourseSummary {
  /** The course code, for example "CS 135". */
  id: string;
  /** The subject code, for example "CS" (the API calls this field `faculty`). */
  subject: string;
  title: string | null;
  /** Null for every course today: the backend column is empty. */
  credits: number | null;
  breadth: string | null;
  ratings: CourseRatings;
  reviewCount: number;
}

export interface Course extends CourseSummary {
  description: string | null;
  /** Free text. The prerequisite text often also holds the antirequisite and corequisite sentences. */
  prerequisites: string | null;
  antirequisites: string | null;
  corequisites: string | null;
}

export interface CourseDetail {
  course: Course;
  sections: Section[];
  professors: CourseProfessor[];
  reviews: CourseReview[];
  /** Today these are the first courses of the same subject, not courses picked for similarity. */
  relatedCourses: Course[];
}

export interface LiveSeats {
  /** Seat counts by class number. Empty unless `isLive`. */
  byClassNumber: ReadonlyMap<number, Seats>;
  /** True only when the numbers came from the UW API just now, not from the stored copy. */
  isLive: boolean;
  refreshedAt: Date | null;
}

type RawCourseSummaryFields = Pick<
  ApiReferencedCourse,
  | "course_id"
  | "title"
  | "credits"
  | "faculty"
  | "breadth_category"
  | "rating_liked"
  | "rating_easy"
  | "rating_useful"
  | "review_count"
>;

export function normalizeCourseSummary(raw: RawCourseSummaryFields): CourseSummary {
  return {
    id: raw.course_id,
    subject: blankToNull(raw.faculty) ?? courseSubject(raw.course_id),
    title: blankToNull(raw.title),
    credits: raw.credits,
    breadth: blankToNull(raw.breadth_category),
    ratings: {
      liked: toRating(raw.rating_liked),
      easy: toRating(raw.rating_easy),
      useful: toRating(raw.rating_useful),
    },
    reviewCount: raw.review_count,
  };
}

export function normalizeCourse(raw: ApiCourse): Course {
  return {
    ...normalizeCourseSummary(raw),
    description: blankToNull(raw.description),
    prerequisites: blankToNull(raw.prerequisites),
    antirequisites: blankToNull(raw.antirequisites),
    corequisites: blankToNull(raw.corequisites),
  };
}

export function normalizeCourseDetail(raw: ApiCourseDetail): CourseDetail {
  return {
    course: normalizeCourse(raw.course),
    // `raw.course.sections` is always empty on this endpoint; the sections are at the top level.
    sections: raw.sections.map((section) => normalizeSection(section.id, section)),
    professors: raw.professors.map(normalizeCourseProfessor),
    reviews: raw.reviews.map(normalizeCourseReview),
    relatedCourses: raw.related_courses.map(normalizeCourse),
  };
}

/**
 * Live seat counts for one course. A "db" answer is the same stored copy the page already has,
 * so it contributes nothing and the page keeps its numbers.
 */
export function normalizeLiveSeats(raw: ApiSeatsResponse): LiveSeats {
  const isLive = raw.source === "live" && raw.sections.length > 0;
  return {
    byClassNumber: new Map(
      isLive ? raw.sections.map((seat) => [seat.class_number, toSeats(seat.enrolled, seat.capacity)]) : [],
    ),
    isLive,
    refreshedAt: isLive ? parseServerDateTime(raw.last_refreshed) : null,
  };
}
