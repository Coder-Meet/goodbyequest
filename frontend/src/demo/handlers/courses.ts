import { http } from "msw";
import type { CourseRow } from "../catalog";
import type { RawCourse, RawSearchResult, RawSection } from "../contract";
import type { DemoDb } from "../db";
import { pyIsoformat } from "../python";
import type { HandlerContext } from "./context";
import { handle, type IdParams, json, notFound } from "./http";
import { query, Validator } from "./validate";

/** `_normalize_query`: "cs341" becomes "CS 341"; anything else is only trimmed. */
function normalizeQuery(text: string): string {
  const stripped = text.trim();
  const match = /^([A-Za-z]{2,6})(\d{3}[A-Za-z]?)$/.exec(stripped);
  return match === null ? stripped : `${match[1]?.toUpperCase() ?? ""} ${match[2]?.toUpperCase() ?? ""}`;
}

const ilike = (value: string | null, fragment: string) => value !== null && value.toLowerCase().includes(fragment.toLowerCase());
const catalogNumber = (courseId: string) => courseId.split(" ")[1] ?? "";
const numericLevel = (courseId: string) => {
  const digits = catalogNumber(courseId).replace(/\D/g, "");
  return digits === "" ? null : Number(digits);
};

/**
 * A section as the reworked backend sends it: with its term, its number (81 for "OLN 081", as UW
 * numbers it) and its one meeting. The catalogue is built from the live backend's captures, which
 * have none of these.
 */
function asReworked(section: RawSection, term: string): RawSection {
  const digits = /(\d+)$/.exec(section.section_code ?? "")?.[1];
  const { day_pattern, start_time, end_time, date_start, date_end, location } = section;
  return {
    ...section,
    term,
    section_number: digits === undefined ? null : Number(digits),
    meetings: [{ day_pattern, start_time, end_time, date_start, date_end, location }],
  };
}

/** A course's sections in a term, as the reworked backend sends them. */
const sectionsOf = (db: DemoDb, courseId: string, term: string) => db.sectionsFor(courseId, term).map((section) => asReworked(section, term));

/** The mock refreshes a course's rows on demand, as the backend does when UW answers: always current. */
const FRESHNESS = "current";

type RatingField = "rating_liked" | "rating_easy" | "rating_useful";
/** `rating_metric`; unknown values fall back to `liked`. */
const ratingFieldOf = (metric: string | null): RatingField => (metric === "easy" ? "rating_easy" : metric === "useful" ? "rating_useful" : "rating_liked");

/** `ORDER BY … DESC NULLS LAST, course_id`. */
const byRating = (field: RatingField | "review_count") => (a: CourseRow, b: CourseRow) =>
  (b[field] ?? -1) - (a[field] ?? -1) || a.course_id.localeCompare(b.course_id);
type Order = (a: CourseRow, b: CourseRow) => number;
const byCourseId: Order = (a, b) => a.course_id.localeCompare(b.course_id);

/** `ORDER BY title ASC|DESC NULLS LAST, course_id ASC|DESC`: untitled courses come last either way. */
const byTitle =
  (direction: 1 | -1): Order =>
  (a, b) => {
    if (a.title !== null && b.title !== null) return direction * (a.title.localeCompare(b.title, "en") || byCourseId(a, b));
    if (a.title === null && b.title === null) return direction * byCourseId(a, b);
    return a.title === null ? 1 : -1;
  };

/** The `sort_by` values; anything else silently sorts by course id. */
const SORTS: ReadonlyMap<string, Order> = new Map<string, Order>([
  ["alpha", byTitle(1)],
  ["alpha-desc", byTitle(-1)],
  ["code", (a, b) => (a.faculty ?? "").localeCompare(b.faculty ?? "") || catalogNumber(a.course_id).localeCompare(catalogNumber(b.course_id)) || byCourseId(a, b)],
  ["rating", byRating("rating_liked")],
  ["ease", byRating("rating_easy")],
  ["useful", byRating("rating_useful")],
  ["reviews", byRating("review_count")],
]);

function search(db: DemoDb, request: Request): RawSearchResult {
  const v = new Validator();
  const q = normalizeQuery(query(request, "q") ?? "");
  const faculty = query(request, "faculty");
  const breadth = query(request, "breadth");
  const professor = query(request, "professor");
  const minLevel = v.integer(query(request, "min_level") ?? "0", ["query", "min_level"], { ge: 0 });
  const minRating = v.number(query(request, "min_rating") ?? "0", ["query", "min_rating"], { ge: 0, le: 5 });
  const ratingField = ratingFieldOf(query(request, "rating_metric"));
  const order = SORTS.get(query(request, "sort_by") ?? "alpha") ?? byCourseId;
  const offered = v.boolean(query(request, "offered_term") ?? "false", ["query", "offered_term"]);
  const limit = v.integer(query(request, "limit") ?? "30", ["query", "limit"], { ge: 1, le: 100 });
  const offset = v.integer(query(request, "offset") ?? "0", ["query", "offset"], { ge: 0 });
  v.done();

  const term = db.publicTerm(query(request, "term"));
  const matches = [...db.catalog.courses.values()].filter(
    (course) =>
      (q === "" || ilike(course.course_id, q) || ilike(course.title, q) || ilike(course.description, q)) &&
      (!faculty || (course.faculty ?? "").toLowerCase().startsWith(faculty.toLowerCase())) &&
      (!breadth || ilike(course.breadth_category, breadth)) &&
      (minLevel === 0 || (numericLevel(course.course_id) ?? -1) >= minLevel) &&
      (minRating === 0 || (course[ratingField] ?? -1) >= minRating) &&
      (!offered || db.offering(term, course.course_id) !== undefined) &&
      (!professor || (db.offering(term, course.course_id)?.sections ?? []).some((section) => ilike(section.professor, professor))),
  );
  // With a query, courses whose id contains it come first.
  const relevance = (course: CourseRow) => (q !== "" && ilike(course.course_id, q) ? 0 : 1);
  const sorted = matches.sort((a, b) => relevance(a) - relevance(b) || order(a, b));
  return { results: sorted.slice(offset, offset + limit).map((course) => ({ ...course, sections: [] })), total: matches.length };
}

function suggest(db: DemoDb, request: Request) {
  const v = new Validator();
  const raw = query(request, "q");
  // An absent q is the default "", which is not validated; an empty q= is.
  const q = raw === null ? "" : v.minLength(raw, ["query", "q"], 1);
  const limit = v.integer(query(request, "limit") ?? "8", ["query", "limit"], { ge: 1, le: 20 });
  v.done();
  const prefix = normalizeQuery(q).toUpperCase();
  if (prefix === "") return [];
  return [...db.catalog.courses.values()]
    .filter((course) => course.course_id.startsWith(prefix) || ilike(course.title, prefix))
    .sort((a, b) => Number(!a.course_id.startsWith(prefix)) - Number(!b.course_id.startsWith(prefix)) || a.course_id.localeCompare(b.course_id))
    .slice(0, limit)
    .map((course) => ({ course_id: course.course_id, title: course.title, faculty: course.faculty, credits: course.credits }));
}

/** Course ids in paths are trimmed and upper-cased by the backend. */
const courseIdOf = (params: IdParams<"courseId">) => params.courseId.trim().toUpperCase();

function findCourse(db: DemoDb, courseId: string): CourseRow {
  const course = db.course(courseId);
  if (course === undefined) throw notFound(`Course '${courseId}' not found`);
  return course;
}

/** The detail page's "related" list: the first eight courses of the subject by id, whatever their level (mismatch A12). */
function relatedCourses(db: DemoDb, courseId: string): RawCourse[] {
  const [subject] = courseId.split(" ");
  return [...db.catalog.courses.values()]
    .filter((course) => course.course_id !== courseId && course.course_id.startsWith(`${subject} `) && /^\d+[A-Z]?$/.test(catalogNumber(course.course_id)))
    .sort((a, b) => a.course_id.localeCompare(b.course_id))
    .slice(0, 8)
    .map((course) => ({ ...course, sections: [] }));
}

export function courseHandlers(context: HandlerContext) {
  return [
    http.get(
      "*/api/courses/suggest",
      handle(context, ({ request }) => json(suggest(context.db(), request))),
    ),
    http.get(
      "*/api/courses/search",
      handle(context, ({ request }) => json(search(context.db(), request))),
    ),
    http.get<IdParams<"courseId">>(
      "*/api/courses/:courseId/sections",
      handle(context, ({ request, params }) => {
        const db = context.db();
        const courseId = courseIdOf(params);
        const term = db.publicTerm(query(request, "term"));
        const age = db.dataAgeSeconds(courseId, term);
        return json({
          sections: sectionsOf(db, courseId, term),
          data_age_seconds: age,
          // The time of the response, not of the refresh, and only when the term has rows.
          last_refreshed: age === null ? null : pyIsoformat(db.nowMicros()),
          term,
          status: FRESHNESS,
        });
      }),
    ),
    http.get<IdParams<"courseId">>(
      "*/api/courses/:courseId/seats",
      handle(context, ({ request, params }) => {
        const db = context.db();
        const courseId = courseIdOf(params);
        const term = db.publicTerm(query(request, "term"));
        const offering = db.offering(term, courseId);
        const now = pyIsoformat(db.nowMicros());
        // Seats never fall back to an older term: no live data for the term means an empty "db" answer.
        if (offering === undefined) return json({ course_id: courseId, sections: [], source: "db", data_age_seconds: null, last_refreshed: now, term, status: FRESHNESS });
        // UW publishes no waitlist numbers, so the reworked backend sends null for both, whatever was stored.
        const sections = offering.seats.map((seat) => ({ ...seat, waitlist: null, waitlist_capacity: null }));
        return json({ course_id: courseId, sections, source: "live", data_age_seconds: 0, last_refreshed: now, term, status: FRESHNESS });
      }),
    ),
    http.get<IdParams<"courseId">>(
      "*/api/courses/:courseId/professors",
      handle(context, ({ params }) => json(context.db().catalog.courseProfessors.get(courseIdOf(params)) ?? [])),
    ),
    http.get<IdParams<"courseId">>(
      "*/api/courses/:courseId/detail",
      handle(context, ({ request, params }) => {
        const db = context.db();
        const courseId = courseIdOf(params);
        const course = findCourse(db, courseId);
        const extras = db.catalog.extras.get(courseId);
        const term = db.publicTerm(query(request, "term"));
        return json({
          course: { ...course, sections: [] },
          professors: extras?.professors ?? [],
          reviews: extras?.reviews ?? [],
          related_courses: relatedCourses(db, courseId),
          sections: sectionsOf(db, courseId, term),
          term,
          sections_status: FRESHNESS,
        });
      }),
    ),
    http.get<IdParams<"courseId">>(
      "*/api/courses/:courseId",
      handle(context, ({ request, params }) => {
        const db = context.db();
        const courseId = courseIdOf(params);
        const term = db.publicTerm(query(request, "term"));
        return json({ ...findCourse(db, courseId), sections: sectionsOf(db, courseId, term) });
      }),
    ),
  ];
}

export function professorHandlers(context: HandlerContext) {
  return [
    http.get<IdParams<"professorId">>(
      "*/api/professors/:professorId",
      handle(context, ({ params }) => {
        const v = new Validator();
        const id = v.integer(params.professorId, ["path", "professor_id"]);
        v.done();
        const professor = context.db().catalog.professors.get(id);
        if (professor === undefined) throw notFound("Professor not found");
        return json(professor);
      }),
    ),
  ];
}
