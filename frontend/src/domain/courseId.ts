/**
 * A course id ("CS 135") as one URL path segment. Ids contain a space, so they are encoded here,
 * exactly once; a route parameter read back from the router is already decoded and must not be
 * decoded again.
 */
export function encodeCourseId(courseId: string): string {
  return encodeURIComponent(courseId.trim());
}

/** The subject part of a course id: "CS" for "CS 135". Falls back to the whole id. */
export function courseSubject(courseId: string): string {
  const id = courseId.trim();
  return (/^[A-Za-z]+/.exec(id)?.[0] ?? id).toUpperCase();
}
