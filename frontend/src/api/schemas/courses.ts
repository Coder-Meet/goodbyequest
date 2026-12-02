import { z } from "zod";
import { nullableKey } from "./common";

/**
 * One section as the course endpoints return it. The API's `component` field is left out on
 * purpose: for most current sections it repeats the section number, so nothing may read it
 * (the type comes from the section code; see `normalizeSection`).
 */
const sectionSchema = z.object({
  /** The Quest class number: the only key that is unique within a course. */
  id: z.number().int(),
  course_id: z.string(),
  section_code: z.string().nullable(),
  professor: z.string().nullable(),
  day_pattern: z.string().nullable(),
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
  location: z.string().nullable(),
  seats_current: z.number().int(),
  seats_capacity: z.number().int(),
  is_closed: z.boolean(),
  // Sections served from the backend's older-term fallback are documented as lacking these two.
  building: nullableKey(z.string()),
  building_name: nullableKey(z.string()),
  date_start: z.string().nullable(),
  date_end: z.string().nullable(),
});

export const courseSchema = z.object({
  course_id: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  credits: z.number().nullable(),
  /** The subject code ("CS"), despite the name. */
  faculty: z.string().nullable(),
  prerequisites: z.string().nullable(),
  antirequisites: z.string().nullable(),
  corequisites: z.string().nullable(),
  breadth_category: z.string().nullable(),
  rating_liked: z.number().nullable(),
  rating_easy: z.number().nullable(),
  rating_useful: z.number().nullable(),
  review_count: z.number().int(),
  /** Filled only by GET /api/courses/{id}; empty in search, detail and related-course payloads. */
  sections: z.array(sectionSchema),
});
export type ApiCourse = z.infer<typeof courseSchema>;

/** Body of GET /api/courses/search. */
export const courseSearchResultSchema = z.object({
  results: z.array(courseSchema),
  /** Matches for the whole query, not for this page. */
  total: z.number().int(),
});

const courseSuggestionSchema = z.object({
  course_id: z.string(),
  title: z.string().nullable(),
  faculty: z.string().nullable(),
  credits: z.number().nullable(),
});

/** Body of GET /api/courses/suggest. The app does not call it (map 1.5); the contract test holds its fixtures to it. */
export const courseSuggestionsSchema = z.array(courseSuggestionSchema);

export const courseProfessorSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  rating_liked: z.number().nullable(),
  rating_clear: z.number().nullable(),
  rating_engaging: z.number().nullable(),
  uwflow_count: z.number().int(),
  rmp_rating: z.number().nullable(),
  rmp_difficulty: z.number().nullable(),
  /** A percentage. The backend sends -1 for "unknown". */
  rmp_would_take_again: z.number().nullable(),
  courses: z.array(z.string()),
});
export type ApiCourseProfessor = z.infer<typeof courseProfessorSchema>;

/** Body of GET /api/courses/{id}/professors. The app does not call it (map 1.5); the contract test holds its fixtures to it. */
export const courseProfessorsSchema = z.array(courseProfessorSchema);

export const reviewSchema = z.object({
  id: z.number().int(),
  professor_name: z.string().nullable(),
  course_comment: z.string().nullable(),
  prof_comment: z.string().nullable(),
  /** Review scores run 0 to 4, unlike the 0 to 5 aggregate ratings. */
  course_easy: z.number().nullable(),
  course_useful: z.number().nullable(),
  /** 0 or 1. */
  liked: z.number().nullable(),
  prof_clear: z.number().nullable(),
  prof_engaging: z.number().nullable(),
  created_at: z.string().nullable(),
});
export type ApiReview = z.infer<typeof reviewSchema>;

/** Body of GET /api/courses/{id}/detail. */
export const courseDetailResponseSchema = z.object({
  course: courseSchema,
  professors: z.array(courseProfessorSchema),
  reviews: z.array(reviewSchema),
  related_courses: z.array(courseSchema),
  sections: z.array(sectionSchema),
});
export type ApiCourseDetail = z.infer<typeof courseDetailResponseSchema>;

/** Body of GET /api/courses/{id}/sections. */
export const sectionsListResponseSchema = z.object({
  sections: z.array(sectionSchema),
  data_age_seconds: z.number().nullable(),
  last_refreshed: z.string().nullable(),
});

const seatInfoSchema = z.object({
  class_number: z.number().int(),
  enrolled: z.number().int(),
  capacity: z.number().int(),
  /** UW publishes no waitlist numbers: the reworked backend always sends null. Nothing reads these two. */
  waitlist: z.number().int().nullable(),
  waitlist_capacity: z.number().int().nullable(),
  is_closed: z.boolean(),
});

/** Body of GET /api/courses/{id}/seats. */
export const seatsResponseSchema = z.object({
  course_id: z.string(),
  sections: z.array(seatInfoSchema),
  /** "live" is the UW API (up to 120 s old); "db" is the stored copy. */
  source: z.enum(["live", "db", "unknown"]).catch("unknown"),
  data_age_seconds: z.number().nullable(),
  last_refreshed: z.string().nullable(),
});
export type ApiSeatsResponse = z.infer<typeof seatsResponseSchema>;
