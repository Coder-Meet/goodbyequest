import type { CourseSummary } from "@/domain/course";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "CS 341" as a whole code: not the start of "CS 3410" or "CS 341E", spaced any way. */
function codePattern(courseId: string): RegExp {
  const [subject = "", number = ""] = courseId.split(/\s+/);
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(subject)}\\s*${escapeRegExp(number)}(?![A-Za-z0-9])`);
}

/**
 * The course chips under a reply (CH-13): only the courses the reply's text names, each once, in
 * the order the server listed them.
 */
export function coursesMentioned(text: string, courses: readonly CourseSummary[]): CourseSummary[] {
  const seen = new Set<string>();
  return courses.filter((course) => {
    if (seen.has(course.id) || !codePattern(course.id).test(text)) return false;
    seen.add(course.id);
    return true;
  });
}
