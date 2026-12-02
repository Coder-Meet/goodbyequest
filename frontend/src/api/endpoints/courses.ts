import type { ApiClient } from "../client";
import {
  courseDetailResponseSchema,
  courseSearchResultSchema,
  sectionsListResponseSchema,
  seatsResponseSchema,
} from "../schemas/courses";
import { courseSegment } from "./paths";

/** Query parameters of GET /api/courses/search, as the backend names them. */
export interface ApiCourseSearchQuery {
  q?: string;
  breadth?: string;
  min_level?: number;
  min_rating?: number;
  rating_metric?: string;
  sort_by?: string;
  offered_term?: boolean;
  /** Courses with a section in the term whose instructor field contains this text. */
  professor?: string;
  term: string;
  limit: number;
  offset: number;
}

export function searchCourses(api: ApiClient, query: ApiCourseSearchQuery, signal?: AbortSignal) {
  return api.request({
    path: "/api/courses/search",
    query: { ...query },
    schema: courseSearchResultSchema,
    signal,
    auth: "none",
  });
}

export function getCourseDetail(api: ApiClient, courseId: string, termCode: string, signal?: AbortSignal) {
  return api.request({
    path: `/api/courses/${courseSegment(courseId)}/detail`,
    query: { term: termCode },
    schema: courseDetailResponseSchema,
    signal,
    timeout: "live",
    auth: "none",
  });
}

export function getCourseSections(api: ApiClient, courseId: string, termCode: string, signal?: AbortSignal) {
  return api.request({
    path: `/api/courses/${courseSegment(courseId)}/sections`,
    query: { term: termCode },
    schema: sectionsListResponseSchema,
    signal,
    timeout: "live",
    auth: "none",
  });
}

export function getCourseSeats(api: ApiClient, courseId: string, termCode: string, signal?: AbortSignal) {
  return api.request({
    path: `/api/courses/${courseSegment(courseId)}/seats`,
    query: { term: termCode },
    schema: seatsResponseSchema,
    signal,
    timeout: "live",
    auth: "none",
  });
}
