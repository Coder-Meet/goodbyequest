import type { ApiCourseProfessor } from "@/api/schemas/courses";
import type { ApiProfessorDetail } from "@/api/schemas/professors";
import { toPercent, toRating } from "./ratings";
import { normalizeProfessorReview, type ProfessorReview } from "./reviews";
import { blankToNull, isPlaceholderName } from "./text";

/** UW Flow ratings, 0 to 5. */
export interface ProfessorRatings {
  liked: number | null;
  clear: number | null;
  engaging: number | null;
}

/** RateMyProfessors figures. `difficulty` is 0 to 5 where higher is harder, not better. */
export interface RmpRatings {
  rating: number | null;
  difficulty: number | null;
  /** 0 to 100, or null when unknown. */
  wouldTakeAgainPercent: number | null;
}

/** A professor as listed on a course's page. */
export interface CourseProfessor {
  id: number;
  name: string;
  /** True for the "Unknown" row in the professors table, which is not a person. */
  isPlaceholder: boolean;
  ratings: ProfessorRatings;
  uwflowCount: number;
  rmp: RmpRatings;
}

/** A professor's own page. */
export interface Professor extends CourseProfessor {
  pictureUrl: string | null;
  rmpRatingCount: number | null;
  /** From RateMyProfessors, and not always right. */
  department: string | null;
  courses: { id: string; title: string | null }[];
  reviews: ProfessorReview[];
}

type RawProfessorFields = Pick<
  ApiCourseProfessor,
  | "id"
  | "name"
  | "rating_liked"
  | "rating_clear"
  | "rating_engaging"
  | "uwflow_count"
  | "rmp_rating"
  | "rmp_difficulty"
  | "rmp_would_take_again"
>;

export function normalizeCourseProfessor(raw: RawProfessorFields): CourseProfessor {
  return {
    id: raw.id,
    name: raw.name.trim(),
    isPlaceholder: isPlaceholderName(raw.name),
    ratings: {
      liked: toRating(raw.rating_liked),
      clear: toRating(raw.rating_clear),
      engaging: toRating(raw.rating_engaging),
    },
    uwflowCount: raw.uwflow_count,
    rmp: {
      rating: toRating(raw.rmp_rating),
      difficulty: toRating(raw.rmp_difficulty),
      wouldTakeAgainPercent: toPercent(raw.rmp_would_take_again),
    },
  };
}

export function normalizeProfessor(raw: ApiProfessorDetail): Professor {
  return {
    ...normalizeCourseProfessor(raw),
    pictureUrl: blankToNull(raw.picture_url),
    rmpRatingCount: raw.rmp_num_ratings,
    department: blankToNull(raw.rmp_department),
    courses: raw.courses.map((course) => ({ id: course.course_id, title: blankToNull(course.title) })),
    reviews: raw.reviews.map(normalizeProfessorReview),
  };
}

/**
 * The professor id from a route parameter, or null when it is not a positive whole number.
 * Checked before any request, so `/app/professors/abc` never reaches the API.
 */
export function parseProfessorId(param: string | null | undefined): number | null {
  if (param == null || !/^\d+$/.test(param)) return null;
  const id = Number(param);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
