import { encodeCourseId } from "@/domain/courseId";

/** A numeric id as a path segment. */
export function idSegment(id: number): string {
  return encodeURIComponent(String(id));
}

/** A course id ("CS 135") as a path segment, encoded exactly once. */
export function courseSegment(courseId: string): string {
  return encodeCourseId(courseId);
}
