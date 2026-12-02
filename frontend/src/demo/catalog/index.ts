import type { z } from "zod";
import { type RawCourse, rawCourse, type RawCourseProfessor, type RawProfessorDetail, type RawProfReview, type RawReview, type RawSeatInfo, type RawSection } from "../contract";
import type { ScenarioProfile } from "../scenarios";
import { capturedCourses, capturedProfessors, capturedTerms, cs135, liveCs135, liveOfferings, searchResults } from "./fixtures";
import { moveToSpring2027, POSTED_COURSES, postSection } from "./posted";

/** A course without its sections: those depend on the term and are looked up per request. */
const courseRow = rawCourse.omit({ sections: true }).strip();
export type CourseRow = z.infer<typeof courseRow>;

export interface TermRow {
  code: string;
  label: string;
  isDefault: boolean;
  isActive: boolean;
}

/** One course's sections in one term, with the seat list in UW's order (not the section order). */
export interface Offering {
  sections: readonly RawSection[];
  seats: readonly RawSeatInfo[];
}

/** What a course's detail page adds to the course: professors from its reviews, and the reviews. */
export interface CourseExtras {
  professors: readonly RawCourseProfessor[];
  reviews: readonly RawReview[];
}

/** Read-only reference data: courses, terms, sections and people. The account data lives in the db. */
export interface Catalog {
  /** Active terms first, in display order; an inactive term holds data no open term shows. */
  terms: readonly TermRow[];
  /** The server's `TERM_CODE`, used when a request names no term and the user has none saved. */
  defaultTerm: string;
  courses: ReadonlyMap<string, CourseRow>;
  offerings: ReadonlyMap<string, ReadonlyMap<string, Offering>>;
  extras: ReadonlyMap<string, CourseExtras>;
  /** `GET /api/courses/{id}/professors`, a different table from the detail list (mismatch A10). */
  courseProfessors: ReadonlyMap<string, readonly RawCourseProfessor[]>;
  professors: ReadonlyMap<number, RawProfessorDetail>;
}

const WINTER_2027 = "1271";
const SPRING_2027 = "1275";
const WINTER_2026 = "1261";

/** Every course object any fixture contains, keyed by id. The first copy wins; the fixtures never disagree. */
function buildCourses(): Map<string, CourseRow> {
  const courses = new Map<string, CourseRow>();
  const add = (course: RawCourse) => {
    if (!courses.has(course.course_id)) courses.set(course.course_id, courseRow.parse(course));
  };
  for (const { base, detail } of capturedCourses) {
    add(base);
    detail.related_courses.forEach(add);
  }
  add(cs135.detail.course);
  cs135.detail.related_courses.forEach(add);
  for (const page of searchResults) page.results.forEach(add);
  return courses;
}

/** Term 1271's sections and seats of one captured course, in the catalogue `kind`. */
function winterOffering(kind: ScenarioProfile["catalog"], captured: (typeof capturedCourses)[number]): Offering {
  if (kind === "sparse") return { sections: captured.sections.sections, seats: captured.seats.sections };
  const live = liveOfferings.get(captured.base.course_id);
  if (live === undefined) throw new Error(`No live capture for ${captured.base.course_id}.`);
  const posted = kind === "posted" && POSTED_COURSES.has(captured.base.course_id);
  return { sections: posted ? live.sections.map(postSection) : live.sections, seats: live.seats };
}

function offeringsFor(kind: ScenarioProfile["catalog"]): Map<string, Map<string, Offering>> {
  const winter2027 = new Map(capturedCourses.map((captured) => [captured.base.course_id, winterOffering(kind, captured)]));
  const cs135Winter2026: Offering = { sections: cs135.sections.sections, seats: cs135.seats.sections };
  const offerings = new Map<string, Map<string, Offering>>([
    [WINTER_2027, winter2027],
    [WINTER_2026, new Map([["CS 135", cs135Winter2026]])],
  ]);
  if (kind !== "sparse") {
    // The morning capture had no CS 135 in 1271; the evening one has its four Winter 2027 sections.
    winter2027.set("CS 135", liveCs135);
    offerings.set(SPRING_2027, new Map([["CS 135", { ...cs135Winter2026, sections: cs135Winter2026.sections.map(moveToSpring2027) }]]));
  }
  return offerings;
}

function termsFor(kind: ScenarioProfile["catalog"]): TermRow[] {
  const active = capturedTerms.terms.map((term) => ({
    code: term.term_code,
    label: term.label,
    isDefault: term.is_default,
    isActive: term.is_active,
  }));
  const inactive: TermRow = { code: WINTER_2026, label: "Winter 2026", isDefault: false, isActive: false };
  // A second open term, as production had before 1271 (1261 and 1265 were both active).
  const spring: TermRow = { code: SPRING_2027, label: "Spring 2027", isDefault: false, isActive: true };
  return kind === "sparse" ? [...active, inactive] : [...active, spring, inactive];
}

function buildExtras(): Map<string, CourseExtras> {
  const extras = new Map<string, CourseExtras>();
  for (const { detail } of [...capturedCourses, cs135]) {
    extras.set(detail.course.course_id, { professors: detail.professors, reviews: detail.reviews });
  }
  return extras;
}

function buildCourseProfessors(): Map<string, readonly RawCourseProfessor[]> {
  return new Map(capturedCourses.map(({ base, professors }) => [base.course_id, professors]));
}

/**
 * A professor page for everyone the course pages link to. Four were captured; the others are
 * built from their course-list entry, their reviews on the captured course pages and the courses
 * that list them, so a click from a course page never lands on a 404.
 */
function buildProfessors(courses: ReadonlyMap<string, CourseRow>): Map<number, RawProfessorDetail> {
  const professors = new Map<number, RawProfessorDetail>(capturedProfessors.map((professor) => [professor.id, professor]));
  const entries = new Map<number, RawCourseProfessor>();
  const coursesOf = new Map<number, Set<string>>();
  const reviewsOf = new Map<string, RawProfReview[]>();

  const lists: [string, readonly RawCourseProfessor[]][] = [
    ...capturedCourses.flatMap(({ base, detail, professors: list }): [string, readonly RawCourseProfessor[]][] => [
      [base.course_id, detail.professors],
      [base.course_id, list],
    ]),
    [cs135.detail.course.course_id, cs135.detail.professors],
  ];
  for (const [courseId, list] of lists) {
    for (const entry of list) {
      if (!entries.has(entry.id)) entries.set(entry.id, entry);
      coursesOf.set(entry.id, (coursesOf.get(entry.id) ?? new Set()).add(courseId));
    }
  }
  for (const { detail } of [...capturedCourses, cs135]) {
    for (const review of detail.reviews) {
      if (review.professor_name === null) continue;
      const list = reviewsOf.get(review.professor_name) ?? [];
      list.push({
        id: review.id,
        course_id: detail.course.course_id,
        course_comment: review.course_comment,
        prof_comment: review.prof_comment,
        liked: review.liked,
        prof_clear: review.prof_clear,
        prof_engaging: review.prof_engaging,
        created_at: review.created_at,
      });
      reviewsOf.set(review.professor_name, list);
    }
  }

  for (const [id, entry] of entries) {
    if (professors.has(id)) continue;
    const reviews = (reviewsOf.get(entry.name) ?? []).sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
    professors.set(id, {
      id,
      name: entry.name,
      picture_url: null,
      rating_liked: entry.rating_liked,
      rating_clear: entry.rating_clear,
      rating_engaging: entry.rating_engaging,
      uwflow_count: entry.uwflow_count,
      rmp_rating: entry.rmp_rating,
      rmp_difficulty: entry.rmp_difficulty,
      rmp_would_take_again: entry.rmp_would_take_again,
      rmp_num_ratings: null,
      rmp_department: null,
      courses: [...(coursesOf.get(id) ?? [])].sort().map((courseId) => ({ course_id: courseId, title: courses.get(courseId)?.title ?? null })),
      reviews: reviews.slice(0, 50),
    });
  }
  return professors;
}

const cache = new Map<ScenarioProfile["catalog"], Catalog>();

/** The catalogue for a scenario. Built once per kind; callers must not mutate it. */
export function getCatalog(kind: ScenarioProfile["catalog"]): Catalog {
  const cached = cache.get(kind);
  if (cached !== undefined) return cached;
  const courses = buildCourses();
  const catalog: Catalog = {
    terms: termsFor(kind),
    defaultTerm: capturedTerms.current_term,
    courses,
    offerings: offeringsFor(kind),
    extras: buildExtras(),
    courseProfessors: buildCourseProfessors(),
    professors: buildProfessors(courses),
  };
  cache.set(kind, catalog);
  return catalog;
}
