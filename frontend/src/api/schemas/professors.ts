import { z } from "zod";

const professorCourseSchema = z.object({
  course_id: z.string(),
  title: z.string().nullable(),
});

/** A professor's review. Unlike a course review it has no easy or useful score. */
export const professorReviewSchema = z.object({
  id: z.number().int(),
  course_id: z.string(),
  course_comment: z.string().nullable(),
  prof_comment: z.string().nullable(),
  /** 0 or 1. */
  liked: z.number().nullable(),
  /** 0 to 4. */
  prof_clear: z.number().nullable(),
  prof_engaging: z.number().nullable(),
  created_at: z.string().nullable(),
});
export type ApiProfessorReview = z.infer<typeof professorReviewSchema>;

/** Body of GET /api/professors/{id}. */
export const professorDetailResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  picture_url: z.string().nullable(),
  rating_liked: z.number().nullable(),
  rating_clear: z.number().nullable(),
  rating_engaging: z.number().nullable(),
  uwflow_count: z.number().int(),
  rmp_rating: z.number().nullable(),
  rmp_difficulty: z.number().nullable(),
  /** A percentage. The backend sends -1 for "unknown". */
  rmp_would_take_again: z.number().nullable(),
  rmp_num_ratings: z.number().int().nullable(),
  rmp_department: z.string().nullable(),
  courses: z.array(professorCourseSchema),
  reviews: z.array(professorReviewSchema),
});
export type ApiProfessorDetail = z.infer<typeof professorDetailResponseSchema>;
