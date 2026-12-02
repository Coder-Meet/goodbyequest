import type { ApiReview } from "@/api/schemas/courses";
import type { ApiProfessorReview } from "@/api/schemas/professors";
import { parseServerDateTime } from "./dates";
import { blankToNull, personName } from "./text";

/** One student's score. Reviews are scored 0 to 4, unlike the 0 to 5 aggregate ratings. */
export interface ReviewScore {
  value: number;
  outOf: 4;
}

export interface CourseReview {
  id: number;
  /** Null when the review names nobody (or the placeholder professor "Unknown"). */
  professorName: string | null;
  courseComment: string | null;
  professorComment: string | null;
  /** True for liked, false for disliked, null when the student did not say. */
  liked: boolean | null;
  easy: ReviewScore | null;
  useful: ReviewScore | null;
  clear: ReviewScore | null;
  engaging: ReviewScore | null;
  createdAt: Date | null;
}

export interface ProfessorReview {
  id: number;
  courseId: string;
  courseComment: string | null;
  professorComment: string | null;
  liked: boolean | null;
  clear: ReviewScore | null;
  engaging: ReviewScore | null;
  createdAt: Date | null;
}

const MAX_REVIEW_SCORE = 4;

export function toReviewScore(value: number | null | undefined): ReviewScore | null {
  if (value == null || !Number.isInteger(value) || value < 0 || value > MAX_REVIEW_SCORE) return null;
  return { value, outOf: MAX_REVIEW_SCORE };
}

/** The API's 0 or 1 flag as a boolean. It is not a score, so it never reads "1/5". */
export function toLiked(value: number | null | undefined): boolean | null {
  if (value === 1) return true;
  return value === 0 ? false : null;
}

export function normalizeCourseReview(raw: ApiReview): CourseReview {
  return {
    id: raw.id,
    professorName: personName(raw.professor_name),
    courseComment: blankToNull(raw.course_comment),
    professorComment: blankToNull(raw.prof_comment),
    liked: toLiked(raw.liked),
    easy: toReviewScore(raw.course_easy),
    useful: toReviewScore(raw.course_useful),
    clear: toReviewScore(raw.prof_clear),
    engaging: toReviewScore(raw.prof_engaging),
    createdAt: parseServerDateTime(raw.created_at),
  };
}

export function normalizeProfessorReview(raw: ApiProfessorReview): ProfessorReview {
  return {
    id: raw.id,
    courseId: raw.course_id,
    courseComment: blankToNull(raw.course_comment),
    professorComment: blankToNull(raw.prof_comment),
    liked: toLiked(raw.liked),
    clear: toReviewScore(raw.prof_clear),
    engaging: toReviewScore(raw.prof_engaging),
    createdAt: parseServerDateTime(raw.created_at),
  };
}
